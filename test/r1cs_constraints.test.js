import assert from "assert";
import fs from "fs";
import path from "path";
import * as binFileUtils from "@iden3/binfileutils";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

// Reads the r1cs file in memory and locates its first linear combination with at least two terms
async function loadR1cs(fileName) {
    const r1cs = {type: "mem", data: new Uint8Array(await fs.promises.readFile(fileName))};
    const {fd, sections} = await binFileUtils.readBinFile(r1cs, "r1cs", 1);
    await fd.close();

    const view = new DataView(r1cs.data.buffer, r1cs.data.byteOffset);
    // Header: n8, prime, nVars, ...
    const n8 = view.getUint32(sections[1][0].p, true);
    const nVars = view.getUint32(sections[1][0].p + 4 + n8, true);

    // Constraints: for each linear combination, the number of terms followed by the terms (signal, coefficient)
    let pos = sections[2][0].p;
    while (view.getUint32(pos, true) < 2) {
        pos += 4 + view.getUint32(pos, true)*(4 + n8);
    }

    return {r1cs, view, nVars, posTerm0: pos + 4, posTerm1: pos + 4 + 4 + n8};
}

describe("R1cs constraints validation", function () {
    this.timeout(1000000000);

    const ptauFileName = path.join("test", "plonk_circuit", "powersOfTau15_final.ptau");
    const r1csFileName = path.join("test", "fflonk", "circuit.r1cs");
    const wtns = path.join("test", "fflonk", "witness.wtns");

    const tools = {
        "groth16 setup": (r1cs) => snarkjs.zKey.newZKey(r1cs, ptau, {type: "mem"}),
        "fflonk setup": (r1cs) => snarkjs.fflonk.setup(r1cs, ptau, {type: "mem"}),
        "wtns check": (r1cs) => snarkjs.wtns.check(r1cs, wtns),
    };

    let curve;
    let ptau;

    before( async () => {
        curve = await getCurveFromName("bn128");
        // A setup that fails does not close its files, so the powers of tau are loaded in memory
        ptau = {type: "mem", data: new Uint8Array(await fs.promises.readFile(ptauFileName))};
    });
    after( async () => {
        await curve.terminate();
    });

    for (const [name, run] of Object.entries(tools)) {
        it (`${name} should accept a valid r1cs file`, async () => {
            const {r1cs} = await loadR1cs(r1csFileName);

            await run(r1cs);
        });

        it (`${name} should reject a signal repeated in a linear combination`, async () => {
            const {r1cs, view, posTerm0, posTerm1} = await loadR1cs(r1csFileName);
            view.setUint32(posTerm1, view.getUint32(posTerm0, true), true);

            await assert.rejects(run(r1cs), /r1cs file is not valid. Signal \d+ is repeated in a linear combination of constraint \d+/);
        });

        it (`${name} should reject a signal that is out of range`, async () => {
            const {r1cs, view, nVars, posTerm0} = await loadR1cs(r1csFileName);
            view.setUint32(posTerm0, nVars, true);

            await assert.rejects(run(r1cs), new RegExp(`r1cs file is not valid. Signal ${nVars} of constraint \\d+ is out of range`));
        });
    }
});
