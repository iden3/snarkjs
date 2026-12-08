/* global BigInt */
import { computeW3, getOmegaCubicRoot } from "../src/fflonk_setup.js";
import { getCurveFromName } from "../src/curves.js";
import * as snarkjs from "../main.js";
import assert from "assert";
import path from "path";

// Roots of unity that fflonk setup stores in the zkey, besides the ones of the domain
describe("Fflonk roots of unity", function () {
    this.timeout(1000000000);

    let bn128;
    let bls12381;

    before(async () => {
        bn128 = await getCurveFromName("bn128");
        bls12381 = await getCurveFromName("bls12381");
    });

    after(async () => {
        await bn128.terminate();
        await bls12381.terminate();
    });

    it("bn128 roots are the ones snarkjs has always used", async () => {
        const Fr = bn128.Fr;

        // These are the expressions that were hardcoded for bn128 before the roots were
        // computed for any curve. zkeys must not change, so the values must be the same.
        const legacyW3 = Fr.exp(
            Fr.e(31624),
            3648040478639879203707734290876212514758060733402672390616367364429301415936n / 3n
        );
        const legacyFirstRoot = Fr.e(467799165886069610036046866799264026481344299079011762026774533774345988080n);

        assert(Fr.eq(computeW3(Fr), legacyW3));
        assert.equal(
            Fr.toObject(computeW3(Fr)).toString(),
            "21888242871839275217838484774961031246154997185409878258781734729429964517155"
        );

        for (let power = 0; power <= 28; power++) {
            const legacyWr = Fr.exp(legacyFirstRoot, 2 ** (28 - power));
            assert(Fr.eq(getOmegaCubicRoot(power, Fr), legacyWr), "wr differs for power " + power);
        }
    });

    for (const curveName of ["bn128", "bls12381"]) {
        it(`${curveName} roots have the properties fflonk needs`, async () => {
            const Fr = (curveName === "bn128" ? bn128 : bls12381).Fr;

            // w3 is a primitive cube root of unity
            const w3 = computeW3(Fr);
            assert(!Fr.eq(w3, Fr.one));
            assert(Fr.eq(Fr.mul(Fr.square(w3), w3), Fr.one));

            // wr is a cube root of the generator of the domain
            for (let power = 0; power <= Fr.s; power++) {
                const wr = getOmegaCubicRoot(power, Fr);
                assert(Fr.eq(Fr.mul(Fr.square(wr), wr), Fr.w[power]), "wr^3 != w for power " + power);
            }
        });
    }

    it("the verifier rejects a key whose wr is not a cube root of w", async () => {
        const zkey = { type: "mem" };
        await snarkjs.fflonk.setup(path.join("test", "circuit2", "circuit.r1cs"), path.join("test", "plonk_circuit", "powersOfTau15_final.ptau"), zkey);
        const { proof, publicSignals } = await snarkjs.fflonk.prove(zkey, path.join("test", "circuit2", "witness.wtns"));
        const vKey = await snarkjs.zKey.exportVerificationKey(zkey);

        assert.equal(await snarkjs.fflonk.verify(vKey, publicSignals, proof), true);

        const errors = [];
        const logger = { error: (msg) => errors.push(msg), info: () => {}, debug: () => {}, warn: () => {} };
        const modified = { ...vKey, wr: (BigInt(vKey.wr) + 1n).toString() };

        assert.equal(await snarkjs.fflonk.verify(modified, publicSignals, proof, logger), false);
        assert.deepEqual(errors, ["Invalid verification key: wr^3 does not equal w"]);
    });
});
