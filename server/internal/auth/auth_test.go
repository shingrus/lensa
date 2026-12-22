package auth

import (
	"strings"
	"testing"
)

const secret = "s3cretPW"

// URLs that url.Parse rejects, or that would send pieces of the password on as the host or port.
var badSMTPURLs = []string{
	"smtp://user:" + secret + "%zz@mail.example.com:587",
	"smtp://user:" + secret + " x@mail.example.com:587",
	"smtp://user:" + secret + "/x@mail.example.com:587",
	"smtp://user:12#" + secret + "@mail.example.com:587",
	"smtp://user:12?" + secret + "@mail.example.com:587",
	"smtp://user:" + secret + "@mail.example.com",
	"smtp://user:" + secret + "@:587",
	"smtp://user:" + secret + "@mail.example.com:0",
	"smtp://user:" + secret + "@mail.example.com:99999",
	"smtps://user:" + secret + "@mail.example.com:465",
	"user:" + secret + "@mail.example.com:587",
	"://" + secret,
}

func TestParseSMTPURL(t *testing.T) {
	for _, good := range []string{
		"smtp://mail.example.com:587",
		"smtp://user%40example.com:p%2F%23%3F@mail.example.com:587/",
		"smtp://user:pw@[2001:db8::1]:25",
	} {
		if _, err := ParseSMTPURL(good); err != nil {
			t.Errorf("%s: %v", good, err)
		}
	}
	for i, bad := range badSMTPURLs {
		if _, err := ParseSMTPURL(bad); err != ErrSMTPURL {
			t.Errorf("case %d: got %v, want ErrSMTPURL", i, err)
		}
	}
}

func TestSendErrorHidesPassword(t *testing.T) {
	for i, bad := range badSMTPURLs {
		err := (&Service{SMTPURL: bad}).send("a@example.com", "s", "b")
		if err == nil || strings.Contains(err.Error(), secret) {
			t.Errorf("case %d: error is missing or holds the password", i)
		}
	}
}
