/* global BigInt */
import assert from "assert";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

describe("powersoftau export json", function () {
    this.timeout(1000000000);

    const power = 3;
    let curve;

    // The stages of a ceremony
    const ptauNew = {type: "mem"};              // No contributions
    const ptauContributed = {type: "mem"};      // One contribution
    const ptauNoPoints = {type: "mem"};         // A response imported without its points
    const ptauPrepared = {type: "mem"};         // With the lagrange sections of the phase 2

    const isDecimal = (s) => (typeof s == "string") && /^[0-9]+$/.test(s);
    const isHex = (s) => (typeof s == "string") && /^([0-9a-f]{2})+$/.test(s);
    const isG1 = (P) => Array.isArray(P) && (P.length == 3) && P.every(isDecimal);
    const isG2 = (P) => Array.isArray(P) && (P.length == 3) && P.every((c) => Array.isArray(c) && (c.length == 2) && c.every(isDecimal));

    before(async () => {
        curve = await getCurveFromName("bn128");

        await snarkjs.powersOfTau.newAccumulator(curve, power, ptauNew);
        await snarkjs.powersOfTau.contribute(ptauNew, ptauContributed, "C1", "Entropy1");
        await snarkjs.powersOfTau.preparePhase2(ptauContributed, ptauPrepared);

        const challenge = {type: "mem"};
        const response = {type: "mem"};
        await snarkjs.powersOfTau.exportChallenge(ptauNew, challenge);
        await snarkjs.powersOfTau.challengeContribute(curve, challenge, response, "Entropy2");
        await snarkjs.powersOfTau.importResponse(ptauNew, response, ptauNoPoints, "C2", false);
    });

    after(async () => {
        await curve.terminate();
    });

    it("exports the points with their coordinates", async () => {
        const json = await snarkjs.powersOfTau.exportJson(ptauContributed);

        assert.equal(json.q, curve.q.toString());
        assert.equal(json.power, power);

        assert.equal(json.tauG1.length, 2 ** (power + 1) - 1);
        assert.equal(json.tauG2.length, 2 ** power);
        assert.equal(json.alphaTauG1.length, 2 ** power);
        assert.equal(json.betaTauG1.length, 2 ** power);
        assert.equal(json.betaG2.length, 1);

        assert(json.tauG1.every(isG1));
        assert(json.tauG2.every(isG2));
        assert(json.alphaTauG1.every(isG1));
        assert(json.betaTauG1.every(isG1));
        assert(json.betaG2.every(isG2));

        // The first point of tauG1 and of tauG2 is the generator
        assert.deepEqual(json.tauG1[0], curve.G1.toObject(curve.G1.g).map((c) => c.toString()));
        assert.deepEqual(json.tauG2[0], curve.G2.toObject(curve.G2.g).map((c) => c.map((v) => v.toString())));

        // The points are the ones of the file
        const tauG1 = curve.G1.fromObject(json.tauG1[5].map(BigInt));
        assert(curve.G1.eq(tauG1, curve.G1.fromRprLEM(ptauContributed.data.slice(), sectionOffset(ptauContributed.data, 2) + 5*curve.G1.F.n8*2)));
    });

    it("exports the contributions with their points and their hashes", async () => {
        const json = await snarkjs.powersOfTau.exportJson(ptauContributed);

        assert.equal(json.contributions.length, 1);
        const c = json.contributions[0];

        assert.equal(c.name, "C1");
        assert.equal(c.type, 0);
        assert(isG1(c.tauG1) && isG2(c.tauG2) && isG1(c.alphaG1) && isG1(c.betaG1) && isG2(c.betaG2));
        for (const k of ["tau", "alpha", "beta"]) {
            assert(isG1(c.key[k].g1_s) && isG1(c.key[k].g1_sx) && isG2(c.key[k].g2_spx), k);
        }
        assert(isHex(c.partialHash) && isHex(c.nextChallenge) && isHex(c.responseHash));
        assert.equal(c.nextChallenge.length, 128);

        // The contribution has the values of the powers of tau after it
        assert.deepEqual(c.tauG1, json.tauG1[1]);
        assert.deepEqual(c.tauG2, json.tauG2[1]);
        assert.deepEqual(c.alphaG1, json.alphaTauG1[0]);
        assert.deepEqual(c.betaG1, json.betaTauG1[0]);
        assert.deepEqual(c.betaG2, json.betaG2[0]);
    });

    it("can be written as JSON", async () => {
        for (const ptau of [ptauNew, ptauContributed, ptauNoPoints, ptauPrepared]) {
            const json = await snarkjs.powersOfTau.exportJson(ptau);

            assert.deepEqual(JSON.parse(JSON.stringify(json)), json);
        }
    });

    it("exports a file that is not prepared for the phase 2", async () => {
        const json = await snarkjs.powersOfTau.exportJson(ptauNew);

        assert.equal(json.contributions.length, 0);
        assert.equal(json.tauG1.length, 2 ** (power + 1) - 1);
        for (const section of ["lTauG1", "lTauG2", "lAlphaTauG1", "lBetaTauG1"]) {
            assert.equal(typeof json[section], "undefined", section);
        }
    });

    it("exports a file that has no points", async () => {
        const json = await snarkjs.powersOfTau.exportJson(ptauNoPoints);

        assert.equal(json.contributions.length, 1);
        assert.equal(json.contributions[0].name, "C2");
        for (const section of ["tauG1", "tauG2", "alphaTauG1", "betaTauG1", "betaG2", "lTauG1", "lTauG2", "lAlphaTauG1", "lBetaTauG1"]) {
            assert.equal(typeof json[section], "undefined", section);
        }
    });

    it("exports the lagrange sections of a file prepared for the phase 2", async () => {
        const json = await snarkjs.powersOfTau.exportJson(ptauPrepared);

        // prepare phase2 computes one more power for tauG1
        assert.equal(json.lTauG1.length, power + 2);
        assert.equal(json.lTauG2.length, power + 1);
        assert.equal(json.lAlphaTauG1.length, power + 1);
        assert.equal(json.lBetaTauG1.length, power + 1);

        for (let p = 0; p <= power; p++) {
            assert.equal(json.lTauG1[p].length, 2 ** p);
            assert(json.lTauG1[p].every(isG1));
            assert.equal(json.lTauG2[p].length, 2 ** p);
            assert(json.lTauG2[p].every(isG2));
        }

        // With one point the lagrange base is the constant 1: the generator
        assert.deepEqual(json.lTauG1[0][0], json.tauG1[0]);
        assert.deepEqual(json.lTauG2[0][0], json.tauG2[0]);
    });

    // Position of the content of a section in a binary file: after the type, the version and the number
    // of sections, every section has its id (4 bytes), its size (8 bytes) and its content
    function sectionOffset(data, idSection) {
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        let pos = 12;
        for (;;) {
            const id = view.getUint32(pos, true);
            const size = Number(view.getBigUint64(pos + 4, true));
            if (id == idSection) return pos + 12;
            pos += 12 + size;
        }
    }
});
