import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import * as binFileUtils from "@iden3/binfileutils";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";
import * as ptauUtils from "../src/powersoftau_utils.js";

describe("powersoftau verify", function () {
    this.timeout(1000000000);

    // With 2^11 points, the sections are split in more than one task when there is more than one thread
    const power = 11;
    const N = 2 ** power;
    const truncatedPower = 6;

    let curve;
    let G1, G2, sG1, sG2;
    let dir;

    // The files of a ceremony
    const contributed = {type: "mem"};      // A contribution and a beacon. Not prepared
    const prepared = {type: "mem"};         // Prepared for the phase 2
    let truncated;                          // Truncated from the prepared one: its top level is copied from it

    // A copy of a file, to change it
    const clone = (memFile) => ({type: "mem", data: memFile.data.slice()});

    async function getSections(memFile) {
        const {fd, sections} = await binFileUtils.readBinFile(memFile, "ptau", 1);
        await fd.close();
        return sections;
    }

    // Verifies the file and returns the result with the errors that were logged
    async function verify(file) {
        const errors = [];
        const logger = {debug() {}, info() {}, warn() {}, error(msg) { errors.push(msg); }};
        const res = await snarkjs.powersOfTau.verify(file, logger);
        return {res, errors};
    }

    async function assertRejected(file, expectedError) {
        const {res, errors} = await verify(file);
        assert.equal(res, false);
        assert.equal(errors.length, 1, errors.join("\n"));
        assert.match(errors[0], expectedError);
    }

    const groupOf = (idSection) => ((idSection == 3) || (idSection == 6) || (idSection == 13)) ? G2 : G1;

    // Position in the file of the point i of a section
    function pointPos(sections, idSection, i) {
        return sections[idSection][0].p + i*groupOf(idSection).F.n8*2;
    }

    // Index in its section of the point j of the level p of the Lagrange evaluations
    const lagrange = (p, j) => 2 ** p - 1 + j;

    function swapPoints(memFile, sections, idSection, i, j) {
        const sG = groupOf(idSection).F.n8*2;
        const pi = pointPos(sections, idSection, i);
        const pj = pointPos(sections, idSection, j);
        const buff = memFile.data.slice(pi, pi + sG);
        assert(!Buffer.from(buff).equals(Buffer.from(memFile.data.subarray(pj, pj + sG))));
        memFile.data.copyWithin(pi, pj, pj + sG);
        memFile.data.set(buff, pj);
    }

    // A copy of the file without the last bytes of a section
    function shrinkSection(memFile, sections, idSection, size) {
        const {p, size: oldSize} = sections[idSection][0];
        const data = new Uint8Array(memFile.data.byteLength - (oldSize - size));
        data.set(memFile.data.subarray(0, p + size));
        data.set(memFile.data.subarray(p + oldSize), p + size);
        // The size of a section is in the 8 bytes before its content
        new DataView(data.buffer).setBigUint64(p - 8, BigInt(size), true);
        return {type: "mem", data: data};
    }

    // Affine point that fulfills the curve equation but does not belong to the subgroup of order r
    function buildPointOutOfSubgroup(G) {
        const F = G.F;
        let x = F.one;
        for (;;) {
            const x3b = F.add(F.mul(F.square(x), x), G.b);
            if (F.isSquare(x3b)) {
                const P = new Uint8Array(F.n8*2);
                P.set(x, 0);
                P.set(F.sqrt(x3b), F.n8);
                if (!G.isZero(G.timesScalar(P, curve.r))) return P;
            }
            x = F.add(x, F.one);
        }
    }

    // Adds to a point of the file a point of the curve of an order that is coprime with r.
    // The pairings of the new point are the same, but it is not in the subgroup of order r.
    function addPointOfTheCofactor(memFile, sections, idSection, i) {
        const G = groupOf(idSection);
        const T = G.timesScalar(buildPointOutOfSubgroup(G), curve.r);
        assert(!G.isZero(T));
        const pos = pointPos(sections, idSection, i);
        G.toRprLEM(memFile.data, pos, G.add(G.fromRprLEM(memFile.data, pos), T));
    }

    before(async () => {
        curve = await getCurveFromName("bls12381");
        G1 = curve.G1;
        G2 = curve.G2;
        sG1 = G1.F.n8*2;
        sG2 = G2.F.n8*2;
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "snarkjs-test-"));

        const ptau0 = {type: "mem"};
        const ptau1 = {type: "mem"};
        await snarkjs.powersOfTau.newAccumulator(curve, power, ptau0);
        await snarkjs.powersOfTau.contribute(ptau0, ptau1, "C1", "Entropy1");
        await snarkjs.powersOfTau.beacon(ptau1, contributed, "B1", "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", 10);
        await snarkjs.powersOfTau.preparePhase2(contributed, prepared);

        await snarkjs.powersOfTau.truncate(prepared, path.join(dir, "pot_"));
        truncated = {type: "mem", data: new Uint8Array(fs.readFileSync(path.join(dir, "pot_06.ptau")))};
    });

    after(async () => {
        if (curve) await curve.terminate();
        if (dir) fs.rmSync(dir, {recursive: true, force: true});
    });

    describe("valid files", function () {
        it("a file that is not prepared", async () => {
            assert.deepEqual(await verify(contributed), {res: true, errors: []});
        });

        it("a prepared file", async () => {
            assert.deepEqual(await verify(prepared), {res: true, errors: []});
        });

        // The small ones are verified with one task for each section
        it("the files truncated from a prepared file", async () => {
            for (let p=1; p<power; p++) {
                const fileName = path.join(dir, `pot_${p.toString().padStart(2, "0")}.ptau`);
                assert.deepEqual(await verify(fileName), {res: true, errors: []}, `power ${p}`);
            }
        });
    });

    describe("the powers of tau", function () {
        // [description, section, points to swap, error]
        const swaps = [
            ["tauG1, in its first half", 2, 5, 9, /tauG1 section. Powers do not match/],
            ["tauG1, in two tasks", 2, 1023, 1024, /tauG1 section. Powers do not match/],
            ["tauG1, in its second half", 2, N + 3, N + 1500, /tauG1 section. Powers do not match/],
            ["tauG1, the last two points", 2, 2*N - 3, 2*N - 2, /tauG1 section. Powers do not match/],
            ["tauG1, the first point", 2, 0, 2, /First element of tau\*G1 section must be the generator/],
            ["tauG1, the second point", 2, 1, 2, /Second element of tau\*G1 section does not match/],
            ["tauG2", 3, 5, 9, /tauG2 section. Powers do not match/],
            ["tauG2, the last two points", 3, N - 2, N - 1, /tauG2 section. Powers do not match/],
            ["tauG2, the second point", 3, 1, 2, /Second element of tau\*G2 section does not match/],
            ["alphaTauG1", 4, 1500, 1600, /alphaTauG1 section. Powers do not match/],
            ["alphaTauG1, the first point", 4, 0, 1, /First element of alpha\*tau\*G1 section/],
            ["betaTauG1", 5, 2, N - 1, /betaTauG1 section. Powers do not match/],
            ["betaTauG1, the first point", 5, 0, 1, /First element of beta\*tau\*G1 section/],
        ];

        for (const [description, idSection, i, j, error] of swaps) {
            it(`rejects a file with two points swapped: ${description}`, async () => {
                for (const file of [contributed, prepared]) {
                    const tampered = clone(file);
                    swapPoints(tampered, await getSections(tampered), idSection, i, j);
                    await assertRejected(tampered, error);
                }
            });
        }

        it("rejects a file with another betaG2", async () => {
            const tampered = clone(contributed);
            const sections = await getSections(tampered);
            tampered.data.copyWithin(pointPos(sections, 6, 0), pointPos(sections, 3, 2), pointPos(sections, 3, 3));
            await assertRejected(tampered, /betaG2 element in betaG2 section does not match/);
        });

        it("rejects a file whose points are not the ones of the next challenge of its last contribution", async () => {
            const tampered = clone(contributed);
            const {fd, sections} = await binFileUtils.readBinFile(tampered, "ptau", 1);
            const contributions = await ptauUtils.readContributions(fd, curve, sections);
            await fd.close();

            // The hash of the next challenge is only in the last contribution
            const nextChallenge = Buffer.from(contributions[contributions.length - 1].nextChallenge);
            const pos = Buffer.from(tampered.data.buffer, tampered.data.byteOffset, tampered.data.byteLength).indexOf(nextChallenge);
            assert(pos >= sections[7][0].p);
            tampered.data[pos] ^= 1;

            await assertRejected(tampered, /Hash of the values does not match the next challenge of the last contributor/);
        });
    });

    describe("the Lagrange evaluations", function () {
        // [description, changes [section, level, point, point], error]
        const swaps = [
            // The even points of a level are tied to the previous level, and all of them to the next one
            ["tauG1, even points of a level", [[12, 4, 2, 6]], /tauG1 \(levels 3 and 4\)/],
            ["tauG1, odd points of a level", [[12, 4, 1, 5]], /tauG1 \(levels 4 and 5\)/],
            ["tauG1, in two tasks", [[12, 11, 1022, 1024]], /tauG1 \(levels 10 and 11\)/],
            ["tauG1, odd points of the level of the power", [[12, power, 1, 1025]], /tauG1 and tauG2/],
            ["tauG2", [[13, 7, 3, 4]], /tauG1 and tauG2/],
            ["tauG2, in the level of the power", [[13, power, 0, N - 1]], /tauG1 and tauG2/],
            ["alphaTauG1", [[14, power, 10, 20]], /alphaTauG1/],
            ["alphaTauG1, in a small level", [[14, 1, 0, 1]], /alphaTauG1/],
            ["betaTauG1", [[15, 9, 0, 511]], /betaTauG1/],
            // The same change in the four sections is only seen in tauG1, against the powers of tau
            ["the same odd points of the level of the power in the four sections", [[12, power, 1, 1025], [13, power, 1, 1025], [14, power, 1, 1025], [15, power, 1, 1025]], /tauG1 \(level 11\)/],
            // The last level of tauG1 is only checked against the powers of tau
            ["tauG1, even points of the last level", [[12, power + 1, 2, 6]], /tauG1 \(level 12\)/],
            ["tauG1, odd points of the last level", [[12, power + 1, 1, 2049]], /tauG1 \(level 12\)/],
            ["tauG1, the last two points", [[12, power + 1, 2*N - 2, 2*N - 1]], /tauG1 \(level 12\)/],
        ];

        for (const [description, changes, error] of swaps) {
            it(`rejects a file with two points swapped: ${description}`, async () => {
                const tampered = clone(prepared);
                const sections = await getSections(tampered);
                for (const [idSection, p, i, j] of changes) {
                    swapPoints(tampered, sections, idSection, lagrange(p, i), lagrange(p, j));
                }
                await assertRejected(tampered, error);
            });
        }

        it("rejects a file with another point in the level 0", async () => {
            for (const idSection of [12, 13, 14, 15]) {
                const tampered = clone(prepared);
                swapPoints(tampered, await getSections(tampered), idSection, lagrange(0, 0), lagrange(1, 0));
                await assertRejected(tampered, /level 0/);
            }
        });

        it("rejects a truncated file with two points swapped", async () => {
            // Its last level is the one of a bigger file
            const swaps = [
                [[[12, truncatedPower + 1, 1, 3]], /tauG1 \(level 7\)/],
                [[[12, truncatedPower + 1, 126, 127]], /tauG1 \(level 7\)/],
                [[[12, truncatedPower, 1, 3], [13, truncatedPower, 1, 3], [14, truncatedPower, 1, 3], [15, truncatedPower, 1, 3]], /tauG1 \(level 6\)/],
                [[[12, 3, 0, 2]], /tauG1 \(levels 2 and 3\)/],
            ];
            for (const [changes, error] of swaps) {
                const tampered = clone(truncated);
                const sections = await getSections(tampered);
                for (const [idSection, p, i, j] of changes) {
                    swapPoints(tampered, sections, idSection, lagrange(p, i), lagrange(p, j));
                }
                await assertRejected(tampered, error);
            }
        });

        it("rejects a file whose sections do not have all the levels", async () => {
            // Without the last point of the evaluations of tauG2
            const sections = await getSections(truncated);
            const size = sections[13][0].size - sG2;
            const tampered = shrinkSection(truncated, sections, 13, size);
            assert.equal((await getSections(tampered))[13][0].size, size);
            assert.equal((await getSections(tampered))[15][0].size, sections[15][0].size);

            await assertRejected(tampered, /Phase2 section 13 does not have all its points/);
        });
    });

    describe("points out of the subgroup of order r", function () {
        // The pairings can not see them: the results of the multiexps are checked
        const changes = [
            ["tauG1, in its first half", 2, 3],
            ["tauG1, in its second half", 2, N + 5],
            ["tauG1, the last point", 2, 2*N - 2],
            ["tauG2", 3, 7],
            ["alphaTauG1", 4, N - 1],
            ["betaTauG1", 5, 9],
            ["the Lagrange evaluations of tauG1", 12, lagrange(5, 3)],
            ["the Lagrange evaluations of tauG1, in the level of the power", 12, lagrange(power, 1)],
            ["the Lagrange evaluations of tauG1, in the last level", 12, lagrange(power + 1, 2049)],
            ["the Lagrange evaluations of tauG2", 13, lagrange(8, 100)],
            ["the Lagrange evaluations of alphaTauG1", 14, lagrange(power, N - 1)],
            ["the Lagrange evaluations of betaTauG1", 15, lagrange(2, 0)],
        ];

        for (const [description, idSection, i] of changes) {
            it(`rejects a file with a point out of the subgroup: ${description}`, async () => {
                const tampered = clone(prepared);
                addPointOfTheCofactor(tampered, await getSections(tampered), idSection, i);
                await assertRejected(tampered, /there are points that are not in the curve or in the subgroup of order r/);
            });
        }

        it("rejects a file with a point out of the curve", async () => {
            for (const [idSection, i] of [[4, 9], [12, lagrange(power + 1, 5)]]) {
                const tampered = clone(prepared);
                // The y coordinate is overwritten with the x coordinate
                const pos = pointPos(await getSections(tampered), idSection, i);
                tampered.data.copyWithin(pos + sG1/2, pos, pos + sG1/2);
                assert.equal((await verify(tampered)).res, false);
            }
        });
    });

    describe("a power with no domain of twice its size", function () {
        // The last level of tauG1 has twice the points of the power. When the field has no roots of unity
        // of that order (bn128 and a power of 28), its domain is the one of the power and a coset of it.
        // Here the curve is told that its field has less roots of unity than it has.
        const extPower = 5;
        const extended = {type: "mem"};
        let s;

        async function withSmallDomain(fn) {
            curve.Fr.s = extPower;
            try {
                return await fn();
            } finally {
                curve.Fr.s = s;
            }
        }

        before(async () => {
            s = curve.Fr.s;
            const ptau0 = {type: "mem"};
            const ptau1 = {type: "mem"};
            await snarkjs.powersOfTau.newAccumulator(curve, extPower, ptau0);
            await snarkjs.powersOfTau.contribute(ptau0, ptau1, "C1", "Entropy1");
            await withSmallDomain(() => snarkjs.powersOfTau.preparePhase2(ptau1, extended));
        });

        it("verifies a prepared file", async () => {
            assert.deepEqual(await withSmallDomain(() => verify(extended)), {res: true, errors: []});
        });

        it("its last level is not the one of the usual domain", async () => {
            await assertRejected(extended, /tauG1 \(level 6\)/);
        });

        it("rejects a file with two points of the last level swapped", async () => {
            // Both in the first half of the level, both in the second and one in each
            for (const [i, j] of [[1, 3], [32, 34], [35, 63], [0, 32], [31, 33]]) {
                const tampered = clone(extended);
                swapPoints(tampered, await getSections(tampered), 12, lagrange(extPower + 1, i), lagrange(extPower + 1, j));
                await withSmallDomain(() => assertRejected(tampered, /tauG1 \(level 6\)/));
            }
        });
    });

    describe("files", function () {
        // The file descriptors that the process has open
        const openFiles = () => fs.readdirSync("/dev/fd").length;

        // fastfile resolves the close of a file before its descriptor is released
        async function assertOpenFiles(expected) {
            for (let i=0; (i<200) && (openFiles() != expected); i++) {
                await new Promise((resolve) => setTimeout(resolve, 10));
            }
            assert.equal(openFiles(), expected);
        }

        it("closes the file when it is valid and when it is not", async function () {
            // There is no list of the open files in every platform
            if (!fs.existsSync("/dev/fd")) this.skip();

            const validFile = path.join(dir, "valid.ptau");
            fs.writeFileSync(validFile, prepared.data);

            const tampered = clone(prepared);
            swapPoints(tampered, await getSections(tampered), 12, lagrange(power, 1), lagrange(power, 3));
            const tamperedFile = path.join(dir, "tampered.ptau");
            fs.writeFileSync(tamperedFile, tampered.data);

            const before = openFiles();

            assert.equal(await snarkjs.powersOfTau.verify(validFile), true);
            await assertOpenFiles(before);

            assert.equal(await snarkjs.powersOfTau.verify(tamperedFile), false);
            await assertOpenFiles(before);
        });

        it("fails with a file that has a section of powers of another size", async () => {
            // Without the last point of tauG1
            const sections = await getSections(contributed);
            const tampered = shrinkSection(contributed, sections, 2, sections[2][0].size - sG1);

            await assert.rejects(snarkjs.powersOfTau.verify(tampered), /Invalid size of section 2/);
        });
    });
});
