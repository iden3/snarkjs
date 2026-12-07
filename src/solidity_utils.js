/*
    Copyright 2018 0KIMS association.

    This file is part of snarkJS.

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

import { Scalar } from "ffjavascript";

// Returns the Solidity verifier template for a protocol and a curve.
//
// Templates are keyed "<protocol>_<curve>" (for example "groth16_bls12381"), which is
// also how the template files are named: verifier_<protocol>_<curve>.sol.ejs
// For bn128 the old key "<protocol>" is accepted too.
export function selectVerifierTemplate(templates, protocol, curve) {
    const key = `${protocol}_${curve}`;

    if (templates && typeof templates[key] === "string") return templates[key];

    if (curve === "bn128" && templates && typeof templates[protocol] === "string") {
        return templates[protocol];
    }

    throw new Error(
        `No Solidity verifier template for protocol ${protocol} on curve ${curve} (expected a template with key "${key}")`
    );
}

function hex(v, nBytes) {
    const s = Scalar.e(v).toString(16);
    if (s.length > nBytes * 2) throw new Error("Value does not fit in " + nBytes + " bytes");
    return s.padStart(nBytes * 2, "0");
}

function isZeroPoint(P) {
    // Points come as [x, y, z] in affine coordinates, where z is 0 only for the point at infinity
    const z = P[2];
    if (Array.isArray(z)) return z.every((c) => Scalar.isZero(Scalar.e(c)));
    return Scalar.isZero(Scalar.e(z));
}

function toWords(hexStr) {
    return hexStr.match(/.{64}/g).map((w) => "0x" + w);
}

// The functions below encode values the way the BLS12-381 precompiles of EIP-2537 expect
// them. A base field element is 64 bytes big endian (two 32-byte words, the first one with
// its 16 top bytes set to zero) and the point at infinity is encoded as all zeros.

// 32-byte word
export function word(v) {
    return "0x" + hex(v, 32);
}

// Base field element: 2 words
export function fpWords(v) {
    return toWords(hex(v, 64));
}

// G1 point: 4 words (x, y)
export function g1Words(P) {
    if (isZeroPoint(P)) return toWords("0".repeat(4 * 64));
    return toWords(hex(P[0], 64) + hex(P[1], 64));
}

// G2 point: 8 words (x.c0, x.c1, y.c0, y.c1)
export function g2Words(P) {
    if (isZeroPoint(P)) return toWords("0".repeat(8 * 64));
    return toWords(hex(P[0][0], 64) + hex(P[0][1], 64) + hex(P[1][0], 64) + hex(P[1][1], 64));
}

// Public signals of a BLS12-381 verifier call. The contracts take at least one public
// signal: when the circuit has none, a single zero is passed.
export function publicSignalsWords(pub) {
    if (pub.length == 0) return [word(0)];
    return pub.map((v) => word(v));
}

// Formats a list of words as a JSON array of strings
export function wordsToArray(words) {
    return "[" + words.map((w) => `"${w}"`).join(",") + "]";
}
