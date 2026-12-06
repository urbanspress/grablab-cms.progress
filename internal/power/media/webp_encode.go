// What this file does: Implements a pure-Go, zero-CGO RIFF VP8L lossless WebP encoder so Milestone 5C generates valid .webp variants identically on Windows and Linux with CGO_ENABLED=0.
// What happens if deleted: Offline WebP variant generation for Milestone 5C Smart Media Vault will fail to compile.

package media

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"io"
	"sort"
)

const (
	vp8lMagicByte      = 0x2f
	vp8lMaxWidthHeight = 16384
	vp8lMaxCodeLen     = 15
)

type bitWriter struct {
	buf   bytes.Buffer
	bits  uint64
	nBits uint32
}

func (bw *bitWriter) writeBits(val uint32, n uint32) {
	if n == 0 {
		return
	}
	bw.bits |= uint64(val&((1<<n)-1)) << bw.nBits
	bw.nBits += n
	for bw.nBits >= 8 {
		bw.buf.WriteByte(byte(bw.bits & 0xff))
		bw.bits >>= 8
		bw.nBits -= 8
	}
}

func (bw *bitWriter) writeReversedBits(code uint32, n uint32) {
	var rev uint32
	for i := uint32(0); i < n; i++ {
		rev = (rev << 1) | ((code >> i) & 1)
	}
	// code is MSB-first of length n; vp8l bit-stream reads MSB of code first at LSB of stream.
	// Since writeBits writes LSB-first, writing the bit-reversed value sends code's MSB first.
	bw.writeBits(rev, n)
}

func (bw *bitWriter) flush() []byte {
	if bw.nBits > 0 {
		bw.buf.WriteByte(byte(bw.bits & 0xff))
		bw.bits = 0
		bw.nBits = 0
	}
	return bw.buf.Bytes()
}

type huffSymFreq struct {
	sym  int
	freq int
}

// buildCodeLengths constructs canonical Huffman code lengths <= maxBits for a frequency histogram.
func buildCodeLengths(freqs []int, maxBits int) []uint32 {
	lengths := make([]uint32, len(freqs))
	var active []huffSymFreq
	for s, f := range freqs {
		if f > 0 {
			active = append(active, huffSymFreq{sym: s, freq: f})
		}
	}
	if len(active) == 0 {
		return lengths
	}
	if len(active) == 1 {
		lengths[active[0].sym] = 1
		return lengths
	}
	if len(active) == 2 {
		lengths[active[0].sym] = 1
		lengths[active[1].sym] = 1
		return lengths
	}

	sort.Slice(active, func(i, j int) bool {
		if active[i].freq == active[j].freq {
			return active[i].sym < active[j].sym
		}
		return active[i].freq > active[j].freq
	})

	// Assign lengths by package-merge / Kraft-balanced depth assignment when <= 256 symbols,
	// or Kraft-safe bounded Shannon lengths adjusted to exact Kraft sum = 1<<maxBits.
	// Using classic Huffman tree first; if depth > maxBits, fall back to balanced Kraft lengths.
	type node struct {
		freq  int
		sym   int
		left  int
		right int
	}
	nodes := make([]node, 0, 2*len(active))
	var pq []int
	for _, a := range active {
		idx := len(nodes)
		nodes = append(nodes, node{freq: a.freq, sym: a.sym, left: -1, right: -1})
		pq = append(pq, idx)
	}
	popMin := func() int {
		best := 0
		for i := 1; i < len(pq); i++ {
			if nodes[pq[i]].freq < nodes[pq[best]].freq {
				best = i
			}
		}
		idx := pq[best]
		pq = append(pq[:best], pq[best+1:]...)
		return idx
	}
	for len(pq) > 1 {
		a := popMin()
		b := popMin()
		idx := len(nodes)
		nodes = append(nodes, node{freq: nodes[a].freq + nodes[b].freq, sym: -1, left: a, right: b})
		pq = append(pq, idx)
	}
	var walk func(idx int, depth uint32)
	maxD := uint32(0)
	walk = func(idx int, depth uint32) {
		n := nodes[idx]
		if n.sym >= 0 {
			lengths[n.sym] = depth
			if depth > maxD {
				maxD = depth
			}
			return
		}
		walk(n.left, depth+1)
		walk(n.right, depth+1)
	}
	walk(pq[0], 0)

	if int(maxD) <= maxBits {
		return lengths
	}

	// Depth exceeded maxBits: assign uniform ceiling log2(len(active)) length (always <= 9 for <= 280 symbols),
	// and shorten the top frequencies by 1 bit until Kraft sum == 1<<L.
	l := uint32(1)
	for (1 << l) < len(active) {
		l++
	}
	for i := range lengths {
		lengths[i] = 0
	}
	for _, a := range active {
		lengths[a.sym] = l
	}
	excess := (1 << l) - len(active)
	for i := 0; i < len(active) && excess > 0; i++ {
		if excess >= 1 {
			lengths[active[i].sym] = l - 1
			excess -= 1
		}
	}
	return lengths
}

func canonicalCodes(codeLengths []uint32) []uint32 {
	var maxL uint32
	for _, cl := range codeLengths {
		if cl > maxL {
			maxL = cl
		}
	}
	if maxL == 0 {
		return make([]uint32, len(codeLengths))
	}
	hist := make([]uint32, maxL+1)
	for _, cl := range codeLengths {
		if cl > 0 {
			hist[cl]++
		}
	}
	nextCode := make([]uint32, maxL+1)
	var code uint32
	for bits := uint32(1); bits <= maxL; bits++ {
		code = (code + hist[bits-1]) << 1
		nextCode[bits] = code
	}
	codes := make([]uint32, len(codeLengths))
	for sym, cl := range codeLengths {
		if cl > 0 {
			codes[sym] = nextCode[cl]
			nextCode[cl]++
		}
	}
	return codes
}

var vp8lCodeLengthOrder = [19]int{
	17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
}

func writeHuffmanTree(bw *bitWriter, freqs []int) ([]uint32, []uint32) {
	var nonZero []int
	for s, f := range freqs {
		if f > 0 {
			nonZero = append(nonZero, s)
		}
	}
	if len(nonZero) == 0 {
		nonZero = []int{0}
	}

	// Use VP8L simple tree encoding for 1 or 2 symbols within [0..255].
	if len(nonZero) == 1 && nonZero[0] < 256 {
		s0 := uint32(nonZero[0])
		bw.writeBits(1, 1) // useSimple = 1
		bw.writeBits(0, 1) // nSymbols - 1 = 0 -> 1 symbol
		if s0 <= 1 {
			bw.writeBits(0, 1) // firstSymbolLengthCode = 1 bit
			bw.writeBits(s0, 1)
		} else {
			bw.writeBits(1, 1) // firstSymbolLengthCode = 8 bits
			bw.writeBits(s0, 8)
		}
		lens := make([]uint32, len(freqs))
		codes := make([]uint32, len(freqs))
		return codes, lens
	}
	if len(nonZero) == 2 && nonZero[0] < 256 && nonZero[1] < 256 {
		s0 := uint32(nonZero[0])
		s1 := uint32(nonZero[1])
		bw.writeBits(1, 1) // useSimple = 1
		bw.writeBits(1, 1) // nSymbols - 1 = 1 -> 2 symbols
		if s0 <= 1 {
			bw.writeBits(0, 1)
			bw.writeBits(s0, 1)
		} else {
			bw.writeBits(1, 1)
			bw.writeBits(s0, 8)
		}
		bw.writeBits(s1, 8)
		lens := make([]uint32, len(freqs))
		lens[s0] = 1
		lens[s1] = 1
		codes := make([]uint32, len(freqs))
		codes[s0] = 0
		codes[s1] = 1
		return codes, lens
	}

	lens := buildCodeLengths(freqs, vp8lMaxCodeLen)
	codes := canonicalCodes(lens)

	// Encode normal code lengths without RLE repeats (simple, compact, deterministic).
	clFreqs := make([]int, 19)
	for _, cl := range lens {
		clFreqs[cl]++
	}
	clLens := buildCodeLengths(clFreqs, 7)
	clNonZero := 0
	for _, cl := range clLens {
		if cl > 0 {
			clNonZero++
		}
	}
	clCodes := canonicalCodes(clLens)

	lastOrder := 3
	for idx := len(vp8lCodeLengthOrder) - 1; idx >= 4; idx-- {
		if clLens[vp8lCodeLengthOrder[idx]] > 0 {
			lastOrder = idx
			break
		}
	}
	nCodes := lastOrder + 1
	bw.writeBits(0, 1) // useSimple = 0
	bw.writeBits(uint32(nCodes-4), 4)
	for i := 0; i < nCodes; i++ {
		bw.writeBits(clLens[vp8lCodeLengthOrder[i]], 3)
	}
	bw.writeBits(0, 1) // useLength = 0 (encode full alphabetSize entries)
	if clNonZero > 1 {
		for _, cl := range lens {
			bw.writeReversedBits(clCodes[cl], clLens[cl])
		}
	}
	return codes, lens
}

// EncodeWebPLossless encodes img into a valid RIFF VP8L lossless WebP stream using pure Go.
func EncodeWebPLossless(w io.Writer, img image.Image) error {
	if img == nil {
		return errors.New("media: nil image")
	}
	bounds := img.Bounds()
	width := bounds.Dx()
	height := bounds.Dy()
	if width <= 0 || height <= 0 || width > vp8lMaxWidthHeight || height > vp8lMaxWidthHeight {
		return errors.New("media: image dimensions out of WebP VP8L bounds")
	}

	nPix := width * height
	gVals := make([]uint8, nPix)
	rVals := make([]uint8, nPix)
	bVals := make([]uint8, nPix)
	aVals := make([]uint8, nPix)

	gFreq := make([]int, 280)
	rFreq := make([]int, 256)
	bFreq := make([]int, 256)
	aFreq := make([]int, 256)
	dFreq := make([]int, 40)
	dFreq[0] = 1

	hasAlpha := uint32(0)
	idx := 0
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			c := img.At(x, y)
			cr, cg, cb, ca := c.RGBA()
			// Convert premultiplied 16-bit RGBA to non-premultiplied 8-bit NRGBA.
			var r8, g8, b8, a8 uint8
			a8 = uint8(ca >> 8)
			if ca == 0xffff {
				r8 = uint8(cr >> 8)
				g8 = uint8(cg >> 8)
				b8 = uint8(cb >> 8)
			} else if ca == 0 {
				r8, g8, b8 = 0, 0, 0
				hasAlpha = 1
			} else {
				hasAlpha = 1
				r8 = uint8(((cr * 0xffff) / ca) >> 8)
				g8 = uint8(((cg * 0xffff) / ca) >> 8)
				b8 = uint8(((cb * 0xffff) / ca) >> 8)
			}
			if a8 < 255 {
				hasAlpha = 1
			}
			gVals[idx] = g8
			rVals[idx] = r8
			bVals[idx] = b8
			aVals[idx] = a8
			gFreq[g8]++
			rFreq[r8]++
			bFreq[b8]++
			aFreq[a8]++
			idx++
		}
	}

	var bw bitWriter
	bw.writeBits(vp8lMagicByte, 8)
	bw.writeBits(uint32(width-1), 14)
	bw.writeBits(uint32(height-1), 14)
	bw.writeBits(hasAlpha, 1)
	bw.writeBits(0, 3) // version = 0
	bw.writeBits(0, 1) // no transforms
	bw.writeBits(0, 1) // no color cache
	bw.writeBits(0, 1) // no meta Huffman image

	gCodes, gLens := writeHuffmanTree(&bw, gFreq)
	rCodes, rLens := writeHuffmanTree(&bw, rFreq)
	bCodes, bLens := writeHuffmanTree(&bw, bFreq)
	aCodes, aLens := writeHuffmanTree(&bw, aFreq)
	_, _ = writeHuffmanTree(&bw, dFreq)

	for i := 0; i < nPix; i++ {
		if gLens[gVals[i]] > 0 {
			bw.writeReversedBits(gCodes[gVals[i]], gLens[gVals[i]])
		}
		if rLens[rVals[i]] > 0 {
			bw.writeReversedBits(rCodes[rVals[i]], rLens[rVals[i]])
		}
		if bLens[bVals[i]] > 0 {
			bw.writeReversedBits(bCodes[bVals[i]], bLens[bVals[i]])
		}
		if aLens[aVals[i]] > 0 {
			bw.writeReversedBits(aCodes[aVals[i]], aLens[aVals[i]])
		}
	}

	vp8lPayload := bw.flush()
	paddedLen := len(vp8lPayload)
	needsPad := paddedLen%2 == 1
	if needsPad {
		paddedLen++
	}
	riffPayloadSize := uint32(4 + 8 + paddedLen)

	var hdr [20]byte
	copy(hdr[0:4], "RIFF")
	binary.LittleEndian.PutUint32(hdr[4:8], riffPayloadSize)
	copy(hdr[8:12], "WEBP")
	copy(hdr[12:16], "VP8L")
	binary.LittleEndian.PutUint32(hdr[16:20], uint32(len(vp8lPayload)))

	if _, err := w.Write(hdr[:]); err != nil {
		return err
	}
	if _, err := w.Write(vp8lPayload); err != nil {
		return err
	}
	if needsPad {
		if _, err := w.Write([]byte{0}); err != nil {
			return err
		}
	}
	return nil
}
