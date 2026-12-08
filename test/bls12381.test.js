/* global BigInt */
import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";
import path from "path";
import fs from "fs";
import assert from "assert";

// Full flow (setup, prove and verify) on the BLS12-381 curve for the three protocols.
describe("BLS12-381 test suite", function () {
    this.timeout(1000000000);

    const dir = path.join("test", "bls12381");
    const ptauFilename = path.join(dir, "powersOfTau10_final.ptau");

    const circuits = [
        { name: "circuit_1pub", input: { a: 11, b: 2 }, nPublic: 1 },
        { name: "circuit_4pub", input: { a: 1, b: 2, c: 3 }, nPublic: 4 },
        { name: "circuit_0pub", input: { a: 5, b: 3 }, nPublic: 0 },
    ];

    const protocols = {
        groth16: {
            setup: async (r1cs, zkey) => {
                // A key can not be exported from a zkey that has no contributions
                const zkey0 = { type: "mem" };
                await snarkjs.zKey.newZKey(r1cs, ptauFilename, zkey0);
                await snarkjs.zKey.contribute(zkey0, zkey, "Test", "Entropy");
            },
            prove: (zkey, wtns) => snarkjs.groth16.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.groth16.verify(vk, pub, proof),
        },
        plonk: {
            setup: (r1cs, zkey) => snarkjs.plonk.setup(r1cs, ptauFilename, zkey),
            prove: (zkey, wtns) => snarkjs.plonk.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.plonk.verify(vk, pub, proof),
        },
        fflonk: {
            setup: (r1cs, zkey) => snarkjs.fflonk.setup(r1cs, ptauFilename, zkey),
            prove: (zkey, wtns) => snarkjs.fflonk.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.fflonk.verify(vk, pub, proof),
        },
    };

    // Templates of the solidity verifiers, loaded as the cli does
    const templates = {};
    for (const fileName of fs.readdirSync("templates")) {
        const m = fileName.match(/^verifier_([a-z0-9]+)_([a-z0-9]+)\.sol\.ejs$/);
        if (!m) continue;
        templates[`${m[1]}_${m[2]}`] = fs.readFileSync(path.join("templates", fileName), "utf8");
    }

    // Value of a group of constants of a verifier (name_0, name_1, ...) as a single number
    const constantValue = (code, name, nWords) => {
        let hex = "";
        for (let j = 0; j < nWords; j++) {
            const m = code.match(new RegExp(`uint256 constant ${name}_${j} += +0x([0-9a-f]{64});`));
            assert(m, `constant ${name}_${j} not found`);
            hex += m[1];
        }
        return BigInt("0x" + hex);
    };

    let curve;

    before(async () => {
        curve = await getCurveFromName("bls12381");
    });

    after(async () => {
        await curve.terminate();
    });

    for (const protocolName of Object.keys(protocols)) {
        const protocol = protocols[protocolName];

        for (const circuit of circuits) {
            it(`${protocolName} full prove, ${circuit.nPublic} public signals`, async () => {
                const r1csFilename = path.join(dir, circuit.name + ".r1cs");
                const wasmFilename = path.join(dir, circuit.name + ".wasm");

                const zkey = { type: "mem" };
                await protocol.setup(r1csFilename, zkey);

                const wtns = { type: "mem" };
                await snarkjs.wtns.calculate(circuit.input, wasmFilename, wtns);

                const { proof, publicSignals } = await protocol.prove(zkey, wtns);

                const vKey = await snarkjs.zKey.exportVerificationKey(zkey);

                assert.equal(vKey.protocol, protocolName);
                assert.equal(vKey.curve, "bls12381");
                assert.equal(proof.curve, "bls12381");
                assert.equal(vKey.nPublic, circuit.nPublic);
                assert.equal(publicSignals.length, circuit.nPublic);

                assert.equal(await protocol.verify(vKey, publicSignals, proof), true);

                if (circuit.nPublic > 0) {
                    // A different public signal must not verify
                    const wrong = publicSignals.slice();
                    wrong[0] = (BigInt(wrong[0]) + 1n).toString();
                    assert.equal(await protocol.verify(vKey, wrong, proof), false);

                    // Neither the same public signal plus the order of the scalar field
                    const aliased = publicSignals.slice();
                    aliased[0] = (BigInt(aliased[0]) + curve.r).toString();
                    assert.equal(await protocol.verify(vKey, aliased, proof), false);
                }

                // The solidity verifier is the one for this curve
                const code = await snarkjs.zKey.exportSolidityVerifier(zkey, templates);

                assert(code.includes("BLS12_PAIRING_CHECK"));
                assert(code.includes("Verifier for the BLS12-381 curve"));
                assert(!code.includes("<%"));
                assert(code.includes(`calldata ${protocolName == "fflonk" ? "pubSignals" : "_pubSignals"})`));
                assert(code.includes(`uint256[${Math.max(circuit.nPublic, 1)}] calldata`));

                // Constants that do not come from the verification key
                const scalarField = code.match(/uint256 constant (?:r|q) += (\d+);/);
                assert.equal(BigInt(scalarField[1]), curve.r);

                if (protocolName != "groth16") {
                    const G1 = curve.G1.toObject(curve.G1.g);
                    assert.equal(constantValue(code, "G1", 4), (G1[0] << 512n) + G1[1]);

                    const negG2 = curve.G2.toObject(curve.G2.toAffine(curve.G2.neg(curve.G2.g)));
                    assert.equal(
                        constantValue(code, "negG2", 8),
                        (negG2[0][0] << 1536n) + (negG2[0][1] << 1024n) + (negG2[1][0] << 512n) + negG2[1][1]
                    );
                }

                // Without the templates of this curve there is no verifier, instead of a wrong one
                const bn128Templates = { groth16: templates.groth16_bn128, plonk: templates.plonk_bn128, fflonk: templates.fflonk_bn128 };
                await assert.rejects(
                    snarkjs.zKey.exportSolidityVerifier(zkey, bn128Templates),
                    /No Solidity verifier template for protocol .* on curve bls12381/
                );
            });
        }
    }
});
