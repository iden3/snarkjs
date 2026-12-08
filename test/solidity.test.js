/* global BigInt */
import { selectVerifierTemplate, word, fpWords, g1Words, g2Words, publicSignalsWords, wordsToArray } from "../src/solidity_utils.js";
import groth16ExportSolidityCallData from "../src/groth16_exportsoliditycalldata.js";
import plonkExportSolidityCallData from "../src/plonk_exportsoliditycalldata.js";
import fflonkExportCallData from "../src/fflonk_export_calldata.js";
import { getCurveFromName } from "../src/curves.js";
import assert from "assert";
import fs from "fs";
import path from "path";

describe("Solidity verifier templates and calldata", function () {
    this.timeout(1000000000);

    describe("template selection", function () {
        const templates = {
            groth16_bn128: "groth16 bn128",
            groth16_bls12381: "groth16 bls12381",
            plonk_bn128: "plonk bn128",
        };

        it("selects the template of the protocol and the curve", async () => {
            assert.equal(selectVerifierTemplate(templates, "groth16", "bn128"), "groth16 bn128");
            assert.equal(selectVerifierTemplate(templates, "groth16", "bls12381"), "groth16 bls12381");
            assert.equal(selectVerifierTemplate(templates, "plonk", "bn128"), "plonk bn128");
        });

        it("accepts templates keyed only by protocol for bn128", async () => {
            const legacy = { groth16: "old groth16", plonk: "old plonk", fflonk: "old fflonk" };

            assert.equal(selectVerifierTemplate(legacy, "groth16", "bn128"), "old groth16");
            assert.equal(selectVerifierTemplate(legacy, "fflonk", "bn128"), "old fflonk");

            // The template for the curve has preference
            assert.equal(selectVerifierTemplate({ groth16: "old", groth16_bn128: "new" }, "groth16", "bn128"), "new");
        });

        it("fails when there is no template for the curve", async () => {
            // A bn128 template must never be used for another curve
            const legacy = { groth16: "old groth16", plonk: "old plonk", fflonk: "old fflonk" };

            assert.throws(() => selectVerifierTemplate(legacy, "groth16", "bls12381"), /No Solidity verifier template for protocol groth16 on curve bls12381/);
            assert.throws(() => selectVerifierTemplate(templates, "plonk", "bls12381"), /plonk_bls12381/);
            assert.throws(() => selectVerifierTemplate(templates, "fflonk", "bn128"), /No Solidity verifier template/);
            assert.throws(() => selectVerifierTemplate(undefined, "groth16", "bn128"), /No Solidity verifier template/);
        });

        it("has a template file for each protocol and curve", async () => {
            for (const protocol of ["groth16", "plonk", "fflonk"]) {
                for (const curve of ["bn128", "bls12381"]) {
                    assert(fs.existsSync(path.join("templates", `verifier_${protocol}_${curve}.sol.ejs`)), `${protocol} ${curve}`);
                }
            }
        });

        it("declares verifyProof as external in every template", async () => {
            // verifyProof returns with the return opcode, that ends the call. If a contract could
            // call it as an internal function, the code after the call would never run.
            for (const protocol of ["groth16", "plonk", "fflonk"]) {
                for (const curve of ["bn128", "bls12381"]) {
                    const template = fs.readFileSync(path.join("templates", `verifier_${protocol}_${curve}.sol.ejs`), "utf8");
                    const declarations = template.match(/function verifyProof\(.*\).*\{/g);

                    assert.equal(declarations.length, 1, `${protocol} ${curve}`);
                    assert.match(declarations[0], /\) external view returns \(bool\) \{$/, `${protocol} ${curve}`);
                }
            }
        });
    });

    describe("bn128 calldata", function () {
        // Output of the exporters before they knew about other curves: it must not change
        const golden = JSON.parse(fs.readFileSync(path.join("test", "solidity_calldata", "bn128_golden.json"), "utf8"));

        after(async () => {
            // The plonk and fflonk exporters build the bn128 curve: finish its threads
            const bn128 = await getCurveFromName("bn128");
            await bn128.terminate();
        });

        it("groth16 calldata does not change", async () => {
            assert.equal(await groth16ExportSolidityCallData(golden.groth16, golden.pub), golden.expected.groth16);
        });

        it("plonk calldata does not change", async () => {
            assert.equal(await plonkExportSolidityCallData(golden.plonk, golden.pub), golden.expected.plonk);
        });

        it("fflonk calldata does not change", async () => {
            assert.equal(await fflonkExportCallData(golden.pub, golden.fflonk), golden.expected.fflonk);
        });

        it("a proof without curve is taken as bn128", async () => {
            const proof = Object.assign({}, golden.groth16);
            delete proof.curve;
            assert.equal(await groth16ExportSolidityCallData(proof, golden.pub), golden.expected.groth16);
        });
    });

    describe("BLS12-381 calldata", function () {
        let curve;

        // Some points and scalars to build proofs with
        let n = 0;
        const g1 = () => curve.G1.toObject(curve.G1.toAffine(curve.G1.timesScalar(curve.G1.g, BigInt(1000 + n++))));
        const g2 = () => curve.G2.toObject(curve.G2.toAffine(curve.G2.timesScalar(curve.G2.g, BigInt(1000 + n++))));
        const fr = () => (curve.r - BigInt(1 + n++));

        const toBig = (words) => BigInt("0x" + words.map((w) => w.slice(2)).join(""));
        const parse = (calldata) => JSON.parse("[" + calldata + "]");

        // Checks the 4 words of a G1 point
        const assertG1 = (words, P) => {
            assert.equal(words.length, 4);
            assert.equal(toBig(words.slice(0, 2)), P[0]);
            assert.equal(toBig(words.slice(2, 4)), P[1]);
        };

        before(async () => {
            curve = await getCurveFromName("bls12381");
        });

        after(async () => {
            await curve.terminate();
        });

        it("encodes values as the EIP-2537 precompiles take them", async () => {
            const P = g1();
            const Q = g2();

            assert.equal(word(1), "0x" + "0".repeat(63) + "1");
            assert.throws(() => word(1n << 256n));

            // A coordinate is two words and the first one has its 16 top bytes set to zero
            const x = fpWords(P[0]);
            assert.equal(x.length, 2);
            assert(x.every((w) => /^0x[0-9a-f]{64}$/.test(w)));
            assert(x[0].startsWith("0x" + "0".repeat(32)));
            assert.equal(toBig(x), P[0]);

            assertG1(g1Words(P), P);

            // x.c0, x.c1, y.c0, y.c1
            const q = g2Words(Q);
            assert.equal(q.length, 8);
            assert.equal(toBig(q.slice(0, 2)), Q[0][0]);
            assert.equal(toBig(q.slice(2, 4)), Q[0][1]);
            assert.equal(toBig(q.slice(4, 6)), Q[1][0]);
            assert.equal(toBig(q.slice(6, 8)), Q[1][1]);

            // The point at infinity is all zeros
            assert(g1Words(curve.G1.toObject(curve.G1.zero)).every((w) => w == word(0)));
            assert(g2Words(curve.G2.toObject(curve.G2.zero)).every((w) => w == word(0)));
            assert.equal(g1Words(curve.G1.toObject(curve.G1.zero)).length, 4);
            assert.equal(g2Words(curve.G2.toObject(curve.G2.zero)).length, 8);

            // Works with the strings of a json file too
            assert.deepEqual(g1Words(P.map((v) => v.toString())), g1Words(P));

            assert.deepEqual(publicSignalsWords([]), [word(0)]);
            assert.deepEqual(publicSignalsWords([5n, "7"]), [word(5), word(7)]);
            assert.equal(wordsToArray([word(1), word(2)]), `["${word(1)}","${word(2)}"]`);
        });

        it("groth16 calldata", async () => {
            const proof = { pi_a: g1(), pi_b: g2(), pi_c: g1(), protocol: "groth16", curve: "bls12381" };
            const pub = [fr(), 7n];

            const args = parse(await groth16ExportSolidityCallData(proof, pub));

            assert.equal(args.length, 4);
            assertG1(args[0], proof.pi_a);
            assert.deepEqual(args[1], g2Words(proof.pi_b));
            assert.equal(args[1].length, 8);
            assertG1(args[2], proof.pi_c);
            assert.deepEqual(args[3].map(BigInt), pub);

            // Without public signals the contract still takes one, that must be zero
            const args0 = parse(await groth16ExportSolidityCallData(proof, []));
            assert.deepEqual(args0[3], [word(0)]);
        });

        it("plonk calldata", async () => {
            const points = ["A", "B", "C", "Z", "T1", "T2", "T3", "Wxi", "Wxiw"];
            const evaluations = ["eval_a", "eval_b", "eval_c", "eval_s1", "eval_s2", "eval_zw"];

            const proof = { protocol: "plonk", curve: "bls12381" };
            for (const name of points) proof[name] = g1();
            for (const name of evaluations) proof[name] = fr();
            const pub = [fr()];

            const args = parse(await plonkExportSolidityCallData(proof, pub));

            assert.equal(args.length, 2);
            assert.equal(args[0].length, 42);
            points.forEach((name, i) => assertG1(args[0].slice(4 * i, 4 * i + 4), proof[name]));
            evaluations.forEach((name, i) => assert.equal(BigInt(args[0][36 + i]), proof[name]));
            assert.deepEqual(args[1].map(BigInt), pub);

            const args0 = parse(await plonkExportSolidityCallData(proof, []));
            assert.deepEqual(args0[1], [word(0)]);
        });

        it("fflonk calldata", async () => {
            const points = ["C1", "C2", "W1", "W2"];
            const evaluations = ["ql", "qr", "qm", "qo", "qc", "s1", "s2", "s3", "a", "b", "c", "z", "zw", "t1w", "t2w", "inv"];

            const proof = { polynomials: {}, evaluations: {}, protocol: "fflonk", curve: "bls12381" };
            for (const name of points) proof.polynomials[name] = g1();
            for (const name of evaluations) proof.evaluations[name] = fr();
            const pub = [fr(), fr(), 3n];

            const args = parse(await fflonkExportCallData(pub, proof));

            assert.equal(args.length, 2);
            assert.equal(args[0].length, 32);
            points.forEach((name, i) => assertG1(args[0].slice(4 * i, 4 * i + 4), proof.polynomials[name]));
            evaluations.forEach((name, i) => assert.equal(BigInt(args[0][16 + i]), proof.evaluations[name]));
            assert.deepEqual(args[1].map(BigInt), pub);

            const args0 = parse(await fflonkExportCallData([], proof));
            assert.deepEqual(args0[1], [word(0)]);
        });
    });
});
