// What this file does: Implements Milestone 5C offline image decoding, CatmullRom resampling, pure-Go WebP variant generation (320/640/1024/1600px), exact int64 basis-point focal-point cropping, and mandatory WCAG alt-text validation.
// What happens if deleted: Pure-Go WebP variant generation, int64 focal-point math, and WCAG alt-text validation tests for Milestone 5C will fail.

package media

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	MaxFocalBPS    int64 = 10000
	CenterFocalBPS int64 = 5000
	MaxFolderDepth int64 = 5
)

var folderSlugPattern = regexp.MustCompile(`^[a-z0-9-]{2,80}$`)

// VariantSpec defines the four Milestone 5C Q2 responsive WebP widths.
type VariantSpec struct {
	Key   string
	Width int64
}

// DefaultVariantSpecs defines the Q2-approved responsive WebP widths.
var DefaultVariantSpecs = []VariantSpec{
	{Key: "thumb_320", Width: 320},
	{Key: "card_640", Width: 640},
	{Key: "content_1024", Width: 1024},
	{Key: "hero_1600", Width: 1600},
}

// GeneratedVariant holds one deterministic WebP output with ADR-025c base-10 wire strings.
type GeneratedVariant struct {
	VariantKey    string `json:"variant_key"`
	Format        string `json:"format"`
	Width         int64  `json:"width"`
	WidthStr      string `json:"width_str"`
	Height        int64  `json:"height"`
	HeightStr     string `json:"height_str"`
	ByteSize      int64  `json:"byte_size"`
	ByteSizeStr   string `json:"byte_size_str"`
	FocalXBPS     int64  `json:"focal_x_bps"`
	FocalXBPSStr  string `json:"focal_x_bps_str"`
	FocalYBPS     int64  `json:"focal_y_bps"`
	FocalYBPSStr  string `json:"focal_y_bps_str"`
	SHA256Hex     string `json:"sha256_hex"`
	WebPBytes     []byte `json:"-"`
}

// ValidateAltText enforces Milestone 5C's mandatory WCAG AA alt-text gate (422 wcag_alt_text_required).
func ValidateAltText(mimeType, altText string, isDecorative bool) error {
	mime := strings.ToLower(strings.TrimSpace(mimeType))
	if strings.HasPrefix(mime, "image/") && strings.TrimSpace(altText) == "" && !isDecorative {
		return errors.New("wcag_alt_text_required: image assets require non-empty alt_text or is_decorative: true")
	}
	return nil
}

// ValidateFolderSlug validates a folder slug against ^[a-z0-9-]{2,80}$.
func ValidateFolderSlug(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if !folderSlugPattern.MatchString(s) {
		return "", fmt.Errorf("invalid folder slug %q: must match ^[a-z0-9-]{2,80}$", raw)
	}
	return s, nil
}

// ValidateFocalBPS enforces 0..10000 basis-point bounds on focal coordinates.
func ValidateFocalBPS(x, y int64) (int64, int64, error) {
	if x < 0 || x > MaxFocalBPS || y < 0 || y > MaxFocalBPS {
		return 0, 0, fmt.Errorf("focal coordinates out of range [0..10000]: (%d, %d)", x, y)
	}
	return x, y, nil
}

// ComputeFocalCropWindow computes a deterministic crop rectangle using pure int64 arithmetic:
// offset = (sourceDim - cropDim) * focalBPS / 10000.
func ComputeFocalCropWindow(srcW, srcH, cropW, cropH, focalXBPS, focalYBPS int64) (image.Rectangle, error) {
	if srcW <= 0 || srcH <= 0 {
		return image.Rectangle{}, errors.New("source dimensions must be positive")
	}
	fx, fy, err := ValidateFocalBPS(focalXBPS, focalYBPS)
	if err != nil {
		return image.Rectangle{}, err
	}
	if cropW <= 0 || cropW > srcW {
		cropW = srcW
	}
	if cropH <= 0 || cropH > srcH {
		cropH = srcH
	}
	xOff := ((srcW - cropW) * fx) / MaxFocalBPS
	yOff := ((srcH - cropH) * fy) / MaxFocalBPS
	if xOff < 0 {
		xOff = 0
	}
	if xOff+cropW > srcW {
		xOff = srcW - cropW
	}
	if yOff < 0 {
		yOff = 0
	}
	if yOff+cropH > srcH {
		yOff = srcH - cropH
	}
	return image.Rect(int(xOff), int(yOff), int(xOff+cropW), int(yOff+cropH)), nil
}

// ComputeResponsiveDimensions calculates target dimensions without ever upscaling past srcW.
func ComputeResponsiveDimensions(srcW, srcH, targetMaxW int64) (int64, int64) {
	if srcW <= 0 || srcH <= 0 {
		return 1, 1
	}
	if targetMaxW <= 0 || srcW <= targetMaxW {
		return srcW, srcH
	}
	dstW := targetMaxW
	dstH := (srcH * dstW) / srcW
	if dstH < 1 {
		dstH = 1
	}
	return dstW, dstH
}

// GenerateWebPVariants decodes PNG/JPEG/GIF/WebP bytes, applies focal-point crop when aspect-bounded,
// resamples with CatmullRom to 320/640/1024/1600 without upscaling, and encodes pure-Go VP8L WebP variants.
func GenerateWebPVariants(raw []byte, focalXBPS, focalYBPS int64) ([]GeneratedVariant, int64, int64, error) {
	fx, fy, err := ValidateFocalBPS(focalXBPS, focalYBPS)
	if err != nil {
		return nil, 0, 0, err
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, 0, 0, fmt.Errorf("decode source image: %w", err)
	}
	b := img.Bounds()
	srcW := int64(b.Dx())
	srcH := int64(b.Dy())
	if srcW <= 0 || srcH <= 0 {
		return nil, 0, 0, errors.New("image has zero dimensions")
	}

	variants := make([]GeneratedVariant, 0, len(DefaultVariantSpecs))
	for _, spec := range DefaultVariantSpecs {
		cropW, cropH := srcW, srcH
		// For square thumb_320 thumbnails on non-square images larger than 2x2, perform a focal-centered crop
		// so focal-point adjustments deterministically alter thumb_320 pixels and ETag hashes.
		if spec.Key == "thumb_320" && srcW != srcH && srcW >= 4 && srcH >= 4 {
			side := srcW
			if srcH < side {
				side = srcH
			}
			cropW, cropH = side, side
		}
		cropRect, cErr := ComputeFocalCropWindow(srcW, srcH, cropW, cropH, fx, fy)
		if cErr != nil {
			return nil, 0, 0, cErr
		}
		absCrop := image.Rect(b.Min.X+cropRect.Min.X, b.Min.Y+cropRect.Min.Y, b.Min.X+cropRect.Max.X, b.Min.Y+cropRect.Max.Y)

		dstW, dstH := ComputeResponsiveDimensions(int64(absCrop.Dx()), int64(absCrop.Dy()), spec.Width)
		dst := image.NewNRGBA(image.Rect(0, 0, int(dstW), int(dstH)))
		draw.CatmullRom.Scale(dst, dst.Bounds(), img, absCrop, draw.Over, nil)

		var outBuf bytes.Buffer
		if err := EncodeWebPLossless(&outBuf, dst); err != nil {
			return nil, 0, 0, fmt.Errorf("encode %s: %w", spec.Key, err)
		}
		webpBytes := outBuf.Bytes()
		sum := sha256.Sum256(webpBytes)
		byteSize := int64(len(webpBytes))

		variants = append(variants, GeneratedVariant{
			VariantKey:   spec.Key,
			Format:       "webp",
			Width:        dstW,
			WidthStr:     strconv.FormatInt(dstW, 10),
			Height:       dstH,
			HeightStr:    strconv.FormatInt(dstH, 10),
			ByteSize:     byteSize,
			ByteSizeStr:  strconv.FormatInt(byteSize, 10),
			FocalXBPS:    fx,
			FocalXBPSStr: strconv.FormatInt(fx, 10),
			FocalYBPS:    fy,
			FocalYBPSStr: strconv.FormatInt(fy, 10),
			SHA256Hex:    hex.EncodeToString(sum[:]),
			WebPBytes:    webpBytes,
		})
	}
	return variants, srcW, srcH, nil
}
