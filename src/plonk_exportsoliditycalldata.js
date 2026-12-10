/*
    Copyright 2021 0KIMS association.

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

import { getCurveFromName } from "./curves.js";
import {  utils }   from "ffjavascript";
const { unstringifyBigInts} = utils;
import { word, g1Words, publicSignalsWords, wordsToArray } from "./solidity_utils.js";

function i2hex(i) {
    return ("0" + i.toString(16)).slice(-2);
}

function p256(n) {
    let nstr = n.toString(16);
    while (nstr.length < 64) nstr = "0"+nstr;
    nstr = `"0x${nstr}"`;
    return nstr;
}

export default async function plonkExportSolidityCallData(_proof, _pub) {
    const proof = unstringifyBigInts(_proof);
    const pub = unstringifyBigInts(_pub);

    if (proof.curve == "bls12381") return plonkExportSolidityCallDataBls12381(proof, pub);

    const curve = await getCurveFromName(proof.curve);
    const G1 = curve.G1;
    const Fr = curve.Fr;

    let inputs = "";
    for (let i=0; i<pub.length; i++) {
        if (inputs != "") inputs = inputs + ",";
        inputs = inputs + p256(pub[i]);
    }

    return `[${p256(proof.A[0])}, ${p256(proof.A[1])},` +
    `${p256(proof.B[0])},${p256(proof.B[1])},` +
    `${p256(proof.C[0])},${p256(proof.C[1])},` +
    `${p256(proof.Z[0])},${p256(proof.Z[1])},` +
    `${p256(proof.T1[0])},${p256(proof.T1[1])},` +
    `${p256(proof.T2[0])},${p256(proof.T2[1])},` +
    `${p256(proof.T3[0])},${p256(proof.T3[1])},` +
    `${p256(proof.Wxi[0])},${p256(proof.Wxi[1])},` +
    `${p256(proof.Wxiw[0])},${p256(proof.Wxiw[1])},` +
    `${p256(proof.eval_a)},` + 
    `${p256(proof.eval_b)},` + 
    `${p256(proof.eval_c)},` + 
    `${p256(proof.eval_s1)},` + 
    `${p256(proof.eval_s2)},` + 
    `${p256(proof.eval_zw)}]` + 
    `[${inputs}]`;
}

// In BLS12-381 a coordinate does not fit in a word. Each point is encoded as the precompiles
// of EIP-2537 take it (4 words), so the proof is 9 points and 6 evaluations: 42 words
function plonkExportSolidityCallDataBls12381(proof, pub) {
    const words = [];

    for (const name of ["A", "B", "C", "Z", "T1", "T2", "T3", "Wxi", "Wxiw"]) {
        words.push(...g1Words(proof[name]));
    }
    for (const name of ["eval_a", "eval_b", "eval_c", "eval_s1", "eval_s2", "eval_zw"]) {
        words.push(word(proof[name]));
    }

    return wordsToArray(words) + "," + wordsToArray(publicSignalsWords(pub));
}
