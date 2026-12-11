// corkboard-push: a tiny helper that Corkboard's server hook runs to deliver a Web Push notification.
// It has no dependencies beyond Go's standard library. Commands:
//
//	corkboard-push vapid <file>                 create the server's push keys if missing, print the public key
//	corkboard-push send --vapid <file> --endpoint URL --p256dh KEY --auth SECRET --payload TEXT [--subject mailto:x] [--ttl N]
//
// "send" prints one line: "OK <status>" (delivered), "GONE <status>" (the subscription no longer exists, so delete it)
// or "ERROR <why>". It exits 0 in all of those cases.
package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"time"
)

var b64 = base64.RawURLEncoding

type vapidKeys struct {
	Private string `json:"private"` // 32-byte P-256 scalar, base64url
	Public  string `json:"public"`  // 65-byte uncompressed point, base64url
}

func loadOrCreateVapid(path string) (*vapidKeys, *ecdsa.PrivateKey, error) {
	if raw, err := os.ReadFile(path); err == nil {
		var k vapidKeys
		if err := json.Unmarshal(raw, &k); err != nil {
			return nil, nil, fmt.Errorf("%s is not valid: %w", path, err)
		}
		d, err := b64.DecodeString(k.Private)
		if err != nil || len(d) != 32 {
			return nil, nil, errors.New("bad private key in " + path)
		}
		priv := new(ecdsa.PrivateKey)
		priv.Curve = elliptic.P256()
		priv.D = new(big.Int).SetBytes(d)
		priv.PublicKey.X, priv.PublicKey.Y = priv.Curve.ScalarBaseMult(d)
		return &k, priv, nil
	}
	ek, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	k := &vapidKeys{Private: b64.EncodeToString(ek.Bytes()), Public: b64.EncodeToString(ek.PublicKey().Bytes())}
	raw, _ := json.MarshalIndent(k, "", "  ")
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		return nil, nil, err
	}
	return loadOrCreateVapid(path)
}

// encryptPayload implements RFC 8291 (aes128gcm) with a single record.
func encryptPayload(plain []byte, uaPublic, authSecret []byte, asPriv *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	uaKey, err := ecdh.P256().NewPublicKey(uaPublic)
	if err != nil {
		return nil, fmt.Errorf("bad subscription key: %w", err)
	}
	shared, err := asPriv.ECDH(uaKey)
	if err != nil {
		return nil, err
	}
	asPub := asPriv.PublicKey().Bytes()
	keyInfo := append([]byte("WebPush: info\x00"), uaPublic...)
	keyInfo = append(keyInfo, asPub...)
	prkKey, err := hkdf.Extract(sha256.New, shared, authSecret)
	if err != nil {
		return nil, err
	}
	ikm, err := hkdf.Expand(sha256.New, prkKey, string(keyInfo), 32)
	if err != nil {
		return nil, err
	}
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	sealed := gcm.Seal(nil, nonce, append(append([]byte{}, plain...), 0x02), nil)
	var out bytes.Buffer
	out.Write(salt)
	binary.Write(&out, binary.BigEndian, uint32(4096))
	out.WriteByte(byte(len(asPub)))
	out.Write(asPub)
	out.Write(sealed)
	return out.Bytes(), nil
}

func vapidHeader(endpoint, subject string, k *vapidKeys, priv *ecdsa.PrivateKey) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", errors.New("bad endpoint")
	}
	hdr, _ := json.Marshal(map[string]string{"typ": "JWT", "alg": "ES256"})
	claims, _ := json.Marshal(map[string]any{"aud": u.Scheme + "://" + u.Host, "exp": time.Now().Add(12 * time.Hour).Unix(), "sub": subject})
	signing := b64.EncodeToString(hdr) + "." + b64.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signing))
	r, s, err := ecdsa.Sign(rand.Reader, priv, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return "vapid t=" + signing + "." + b64.EncodeToString(sig) + ", k=" + k.Public, nil
}

func send(args []string) int {
	fs := flag.NewFlagSet("send", flag.ContinueOnError)
	vfile := fs.String("vapid", "", "keys file")
	endpoint := fs.String("endpoint", "", "")
	p256dh := fs.String("p256dh", "", "")
	auth := fs.String("auth", "", "")
	payload := fs.String("payload", "", "")
	subject := fs.String("subject", "mailto:corkboard@localhost", "")
	ttl := fs.Int("ttl", 86400, "")
	if err := fs.Parse(args); err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	k, priv, err := loadOrCreateVapid(*vfile)
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	uaPub, e1 := b64.DecodeString(*p256dh)
	authSecret, e2 := b64.DecodeString(*auth)
	if e1 != nil || e2 != nil {
		fmt.Println("ERROR bad subscription keys")
		return 0
	}
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	body, err := encryptPayload([]byte(*payload), uaPub, authSecret, asPriv, salt)
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	authz, err := vapidHeader(*endpoint, *subject, k, priv)
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	req, err := http.NewRequest("POST", *endpoint, bytes.NewReader(body))
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", strconv.Itoa(*ttl))
	req.Header.Set("Urgency", "high")
	req.Header.Set("Authorization", authz)
	resp, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
	if err != nil {
		fmt.Println("ERROR", err)
		return 0
	}
	defer resp.Body.Close()
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
	switch {
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		fmt.Println("OK", resp.StatusCode)
		return 0
	case resp.StatusCode == 404 || resp.StatusCode == 410:
		fmt.Println("GONE", resp.StatusCode)
		return 0
	default:
		fmt.Println("ERROR", resp.StatusCode, string(msg))
		return 0
	}
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: corkboard-push vapid <file> | send ...")
		os.Exit(2)
	}
	switch os.Args[1] {
	case "vapid":
		if len(os.Args) < 3 {
			os.Exit(2)
		}
		k, _, err := loadOrCreateVapid(os.Args[2])
		if err != nil {
			fmt.Println("ERROR", err)
			os.Exit(1)
		}
		fmt.Println(k.Public)
	case "send":
		os.Exit(send(os.Args[2:]))
	default:
		os.Exit(2)
	}
}
