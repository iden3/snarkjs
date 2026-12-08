import assert from "assert";
import path from "path";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

// Encodings of a public signal that BigInt() may be able to parse, but that are not a canonical number
const NOT_CANONICAL = [
    ["a string with a leading space", (v) => " " + v.toString()],
    ["a string with a trailing new line", (v) => v.toString() + "\n"],
    ["a binary string", (v) => "0b" + v.toString(2)],
    ["an octal string", (v) => "0o" + v.toString(8)],
    ["a hexadecimal string with an uppercase prefix", (v) => "0X" + v.toString(16)],
    ["an empty string", () => ""],
    ["a number", (v) => Number(v)],
    ["a boolean", () => true],
    ["null", () => null],
    ["an array", (v) => [v.toString()]],
    ["an object", (v) => ({value: v.toString()})],
];

describe("Public signals validation", function () {
    this.timeout(1000000000);

    const ptau = path.join("test", "plonk_circuit", "powersOfTau15_final.ptau");
    const circuits = {groth16: "groth16", plonk: "plonk_circuit", fflonk: "fflonk"};
    let curve;

    before( async () => {
        curve = await getCurveFromName("bn128");
    });
    after( async () => {
        await curve.terminate();
    });

    for (const [protocol, dir] of Object.entries(circuits)) {
        describe(protocol, () => {
            const zkey = {type: "mem"};
            let vKey;
            let proof;
            let publicSignals;

            const verify = (signals) => snarkjs[protocol].verify(vKey, signals, proof);
            const replaceFirst = (value) => [value, ...publicSignals.slice(1)];

            before( async () => {
                const r1cs = path.join("test", dir, "circuit.r1cs");
                if (protocol == "groth16") {
                    // A key can not be exported from a zkey that has no contributions
                    const zkey0 = {type: "mem"};
                    await snarkjs.zKey.newZKey(r1cs, ptau, zkey0);
                    await snarkjs.zKey.contribute(zkey0, zkey, "Test", "Entropy");
                } else {
                    await snarkjs[protocol].setup(r1cs, ptau, zkey);
                }
                vKey = await snarkjs.zKey.exportVerificationKey(zkey);
                ({proof, publicSignals} = await snarkjs[protocol].prove(zkey, path.join("test", dir, "witness.wtns")));
            });

            it ("should accept decimal strings, hexadecimal strings and BigInts", async () => {
                assert.strictEqual(await verify(publicSignals), true);
                assert.strictEqual(await verify(publicSignals.map((s) => "0x" + BigInt(s).toString(16))), true);
                assert.strictEqual(await verify(publicSignals.map((s) => BigInt(s))), true);
            });

            it ("should reject a wrong number of public signals", async () => {
                assert.strictEqual(await verify(publicSignals.slice(1)), false);
                assert.strictEqual(await verify([...publicSignals, "0"]), false);
            });

            it ("should reject public signals that are not an array", async () => {
                assert.strictEqual(await verify(Object.assign({length: publicSignals.length}, publicSignals)), false);
                assert.strictEqual(await verify(publicSignals[0]), false);
                assert.strictEqual(await verify(null), false);
            });

            it ("should reject a sparse array of public signals", async () => {
                const sparse = [...publicSignals];
                delete sparse[0];
                assert.strictEqual(await verify(sparse), false);
                assert.strictEqual(await verify(new Array(publicSignals.length)), false);
            });

            for (const [description, encode] of NOT_CANONICAL) {
                it (`should reject a public signal encoded as ${description}`, async () => {
                    assert.strictEqual(await verify(replaceFirst(encode(BigInt(publicSignals[0])))), false);
                });
            }

            it ("should reject a public signal that is not in the field", async () => {
                const v = BigInt(publicSignals[0]);
                assert.strictEqual(await verify(replaceFirst((v + curve.r).toString())), false);
                assert.strictEqual(await verify(replaceFirst(v + curve.r)), false);
                assert.strictEqual(await verify(replaceFirst(v - curve.r)), false);
            });

            if (protocol == "groth16") {
                it ("should reject a string that the range check and the encoding parse in a different way", async () => {
                    const wtns = {type: "mem"};
                    await snarkjs.wtns.calculate({a: 16, b: 2}, path.join("test", dir, "circuit.wasm"), wtns);
                    const res = await snarkjs.groth16.prove(zkey, wtns);

                    // The public signal a is 16 = 0x10. The string "10\n" used to pass the range check as
                    // the number 10, and then it was encoded as the hexadecimal number 0x10.
                    assert.strictEqual(res.publicSignals[1], "16");
                    assert.strictEqual(await snarkjs.groth16.verify(vKey, res.publicSignals, res.proof), true);
                    assert.strictEqual(await snarkjs.groth16.verify(vKey, [res.publicSignals[0], "10\n"], res.proof), false);
                });
            }
        });
    }
});
