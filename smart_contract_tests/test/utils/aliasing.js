/* global BigInt */
import * as snarkjs from "snarkjs";

// Builds a proof with a prover that is not honest. To compute the challenges, the public
// signal `index` is hashed as its value plus the order of the scalar field: a different
// number that is the same element of the field.
//
// The proof is valid for a verifier that takes that number as the public signal. Such a
// verifier accepts two different public signals for the same statement, so the returned
// public signals (with the aliased one) must never be accepted.
export async function proveWithAliasedPublicSignal(protocol, zkey, wtns, index) {
    // The honest public signals, to know the scalar that must be replaced
    const { publicSignals } = await snarkjs[protocol].prove(zkey, wtns);

    const vKey = await snarkjs.zKey.exportVerificationKey(zkey);
    const curve = await snarkjs.curves.getCurveFromName(vKey.curve);
    const Fr = curve.Fr;

    const value = BigInt(publicSignals[index]);
    const aliased = value + curve.r;
    if (aliased >= (1n << 256n)) throw new Error("The aliased public signal does not fit in a word");

    // The transcript writes each scalar with Fr.toRprBE
    const isOwn = Object.prototype.hasOwnProperty.call(Fr, "toRprBE");
    const toRprBE = Fr.toRprBE;
    let replaced = 0;
    Fr.toRprBE = function (buff, offset, element) {
        if (Fr.toObject(element) !== value) return toRprBE.call(this, buff, offset, element);

        const hex = aliased.toString(16).padStart(64, "0");
        for (let i = 0; i < 32; i++) buff[offset + i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
        replaced++;
    };

    let proof;
    try {
        ({ proof } = await snarkjs[protocol].prove(zkey, wtns));
    } finally {
        if (isOwn) {
            Fr.toRprBE = toRprBE;
        } else {
            delete Fr.toRprBE;
        }
    }

    if (replaced != 1) throw new Error(`The public signal was hashed ${replaced} times instead of once`);

    const aliasedPublicSignals = publicSignals.slice();
    aliasedPublicSignals[index] = aliased.toString();

    return { proof, publicSignals: aliasedPublicSignals };
}
