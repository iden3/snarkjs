import assert from "assert";
import fs from "fs";
import path from "path";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

// In a groth16 zkey that has no phase 2 contribution delta is one, so anybody can forge proofs for
// its verification key: vk_gamma_2 and vk_delta_2 are the same point.
describe("Groth16 zkey without phase 2 contributions", function () {
    this.timeout(1000000000);

    const circuits = {
        bn128: {
            ptau: path.join("test", "plonk_circuit", "powersOfTau15_final.ptau"),
            r1cs: path.join("test", "circuit2", "circuit.r1cs"),
            wtns: path.join("test", "circuit2", "witness.wtns"),
        },
        bls12381: {
            ptau: path.join("test", "bls12381", "powersOfTau10_final.ptau"),
            r1cs: path.join("test", "bls12381", "circuit_4pub.r1cs"),
            wasm: path.join("test", "bls12381", "circuit_4pub.wasm"),
        },
    };

    // A logger that keeps the warnings
    function newLogger() {
        const warnings = [];
        return { warnings, warn: (msg) => warnings.push(msg), info: () => {}, debug: () => {}, error: () => {} };
    }

    for (const curveName of Object.keys(circuits)) {
        describe(curveName, function () {
            const circuit = circuits[curveName];
            const zkeyNew = { type: "mem" };
            const zkeyContributed = { type: "mem" };
            let curve;
            let wtns;

            before(async () => {
                curve = await getCurveFromName(curveName);

                await snarkjs.zKey.newZKey(circuit.r1cs, circuit.ptau, zkeyNew);
                await snarkjs.zKey.contribute(zkeyNew, zkeyContributed, "Test", "Entropy");

                if (circuit.wtns) {
                    wtns = circuit.wtns;
                } else {
                    wtns = { type: "mem" };
                    await snarkjs.wtns.calculate({ a: 1, b: 2, c: 0 }, circuit.wasm, wtns);
                }
            });

            after(async () => {
                await curve.terminate();
            });

            it("does not export the verification key of a zkey without contributions", async () => {
                await assert.rejects(snarkjs.zKey.exportVerificationKey(zkeyNew), /SOUNDNESS ERROR.*no phase 2 contribution/);
            });

            it("does not export the Solidity verifier of a zkey without contributions", async () => {
                const templates = {};
                templates[`groth16_${curveName}`] = fs.readFileSync(path.join("templates", `verifier_groth16_${curveName}.sol.ejs`), "utf8");

                await assert.rejects(snarkjs.zKey.exportSolidityVerifier(zkeyNew, templates), /SOUNDNESS ERROR.*no phase 2 contribution/);

                const code = await snarkjs.zKey.exportSolidityVerifier(zkeyContributed, templates);
                assert(code.includes("contract Groth16Verifier"));
            });

            it("exports the verification key after a contribution, and verifies without warnings", async () => {
                const vKey = await snarkjs.zKey.exportVerificationKey(zkeyContributed);
                assert.notDeepEqual(vKey.vk_delta_2, vKey.vk_gamma_2);

                const { proof, publicSignals } = await snarkjs.groth16.prove(zkeyContributed, wtns);
                const logger = newLogger();

                assert.equal(await snarkjs.groth16.verify(vKey, publicSignals, proof, logger), true);
                assert.deepEqual(logger.warnings, []);
            });

            it("warns when it verifies with the key of a zkey without contributions", async () => {
                // The contribution only changes delta: the key of the new zkey is the same with delta = gamma
                const vKey = await snarkjs.zKey.exportVerificationKey(zkeyContributed);
                vKey.vk_delta_2 = vKey.vk_gamma_2;

                const { proof, publicSignals } = await snarkjs.groth16.prove(zkeyNew, wtns);
                const logger = newLogger();

                // The proof is valid for that key, that may be in use already: it is not rejected
                assert.equal(await snarkjs.groth16.verify(vKey, publicSignals, proof, logger), true);
                assert.equal(logger.warnings.length, 1);
                assert.match(logger.warnings[0], /SOUNDNESS WARNING.*no phase 2 contribution/);
            });

            it("warns when it verifies a zkey without contributions", async () => {
                const loggerNew = newLogger();
                assert.equal(await snarkjs.zKey.verifyFromR1cs(circuit.r1cs, circuit.ptau, zkeyNew, loggerNew), true);
                assert.equal(loggerNew.warnings.length, 1);
                assert.match(loggerNew.warnings[0], /SOUNDNESS WARNING.*no phase 2 contribution/);

                const loggerContributed = newLogger();
                assert.equal(await snarkjs.zKey.verifyFromR1cs(circuit.r1cs, circuit.ptau, zkeyContributed, loggerContributed), true);
                assert.deepEqual(loggerContributed.warnings, []);
            });
        });
    }

    it("does not affect the keys of plonk and fflonk, that have no phase 2", async () => {
        const circuit = circuits.bn128;

        for (const protocol of ["plonk", "fflonk"]) {
            const zkey = { type: "mem" };
            await snarkjs[protocol].setup(circuit.r1cs, circuit.ptau, zkey);

            const vKey = await snarkjs.zKey.exportVerificationKey(zkey);
            assert.equal(vKey.protocol, protocol);
        }

        const curve = await getCurveFromName("bn128");
        await curve.terminate();
    });
});
