package ingest

import (
	"reflect"
	"testing"
)

func TestRefsIn(t *testing.T) {
	got := refsIn("SHOP", "checkout.spec.ts > SHOP-12 pays by card (shop-3, SHOP-TC-4, SHOP-12)")
	if want := []int{12, 3}; !reflect.DeepEqual(got, want) {
		t.Fatalf("refsIn = %v, want %v", got, want)
	}
	if got := refsIn("SHOP", "WORKSHOP-1 and SHOP-1234567890"); got != nil {
		t.Fatalf("refsIn matched inside words or long numbers: %v", got)
	}
}

func TestItemNumbers(t *testing.T) {
	got, err := itemNumbers("SHOP", "SHOP-1, shop-7")
	if err != nil || !reflect.DeepEqual(got, []int{1, 7}) {
		t.Fatalf("itemNumbers = %v, %v", got, err)
	}
	if _, err := itemNumbers("SHOP", "WEB-1"); err == nil {
		t.Fatal("an item from another project was accepted")
	}
	if got, err := itemNumbers("SHOP", ""); err != nil || got != nil {
		t.Fatalf("empty list = %v, %v", got, err)
	}
}
