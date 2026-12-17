import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";

import * as snarkjs from "../main.js";
import * as binFileUtils from "@iden3/binfileutils";
import { blake2b } from "@noble/hashes/blake2b";
import { getCurveFromName } from "../src/curves.js";
import * as ptauUtils from "../src/powersoftau_utils.js";
import firstChallengeTable from "../src/powersoftau_first_challenges.js";
import * as misc from "../src/misc.js";

describe("powersoftau new", function () {
    this.timeout(1000000000);

    // Calculated when the points were written and hashed one at a time, with the JavaScript blake2b.
    // The power 17 has more points than a block, and its sections do not end at the end of a block.
    const firstChallengeHashes = {
        bn128: {
            1: "e809c07e01ec4d01624089c1f4009ec9ba62964e9056113d2fa6f3bfdf29ff2cc4ebcda749cd53327598cb0caac7dbe3b50cda3f75c64f87845ce6345fd964e4",
            4: "2054432085403180e1678602c83562f1f4ddefafb4b9e7171b53070455a4cc6db11b2e5bfe5e89c0cb9ab4a7b3b9fd5a17bad62ad5ba013c34e7dd2fbb4f143b",
            17: "d27bebee8c0abf5066dd8742fa7de8c454bea04a8afad209d51f58ec16bcea9e02b2774d6d408b4a71af1986203a7ed7d9d2d6d5fb7c5318b8d58183a15b9706",
        },
        bls12381: {
            1: "672271a0af0bd2f304cb1d94cd942d2fdfe601802d16064214b604267aaca7dda49ed4e7531cab98df6a086f62ec6985067c7d72d8e6228580177a9780760043",
            4: "351f5c7d2398a94d8a219a3603dbdcbda8a67123d511e01b9c225df024e0f202a2414ed48ad78579517f0945482965dbe6239fbff90d4ea85a47879641c2320e",
            17: "95216682d962dc097a1b97abfa5d9c67a2affcdaf1c9cd8e0d6627c435091443f7300880142675eb02f046355fbd7ecba7b5b7e42e7ac606d85df339ad0d47e9",
        },
    };

    const toHex = (buff) => Buffer.from(buff).toString("hex");

    let dir;

    before(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "snarkjs-test-"));
    });

    after(async () => {
        if (dir) fs.rmSync(dir, {recursive: true, force: true});
    });

    // n times the point, built one point at a time
    function points(buffPoint, n) {
        const res = new Uint8Array(buffPoint.byteLength * n);
        for (let i=0; i<n; i++) res.set(buffPoint, i*buffPoint.byteLength);
        return res;
    }

    async function assertNewAccumulator(fileName, curve, power) {
        const {fd, sections} = await binFileUtils.readBinFile(fileName, "ptau", 1);
        try {
            const header = await ptauUtils.readPTauHeader(fd, sections);
            assert.equal(header.curve.name, curve.name);
            assert.equal(header.power, power);
            assert.equal(header.ceremonyPower, power);

            const n = 2 ** power;
            const expected = [
                [2, curve.G1.oneAffine, 2*n - 1],
                [3, curve.G2.oneAffine, n],
                [4, curve.G1.oneAffine, n],
                [5, curve.G1.oneAffine, n],
                [6, curve.G2.oneAffine, 1],
            ];
            for (const [idSection, buffPoint, nPoints] of expected) {
                assert.equal(sections[idSection].length, 1, `section ${idSection}`);
                assert.equal(sections[idSection][0].size, buffPoint.byteLength * nPoints, `section ${idSection}`);

                const buff = await binFileUtils.readSection(fd, sections, idSection);
                assert(Buffer.from(buff.buffer, buff.byteOffset, buff.byteLength).equals(points(buffPoint, nPoints)), `points of section ${idSection}`);
            }

            assert.deepEqual(await ptauUtils.readContributions(fd, curve, sections), []);

            // Nothing else in the file
            const last = sections[7][0];
            assert.equal(last.p + last.size, fd.totalSize);
            assert.equal(sections.filter((s) => s).length, 7);
        } finally {
            await fd.close();
        }
    }

    for (const curveName of ["bn128", "bls12381"]) {
        describe(curveName, function () {
            let curve;

            before(async () => {
                curve = await getCurveFromName(curveName);
            });

            after(async () => {
                await curve.terminate();
            });

            for (const power of [1, 4, 17]) {
                it(`power ${power}: writes the generator in every point and returns the hash of the first challenge`, async () => {
                    const fileName = path.join(dir, `${curveName}_${power}.ptau`);

                    const hash = await snarkjs.powersOfTau.newAccumulator(curve, power, fileName);

                    assert(hash instanceof Uint8Array);
                    assert.equal(hash.constructor, Uint8Array);
                    assert.equal(toHex(hash), firstChallengeHashes[curveName][power]);
                    assert.equal(toHex(ptauUtils.calculateFirstChallengeHash(curve, power)), firstChallengeHashes[curveName][power]);
                    assert.equal(toHex(ptauUtils.computeFirstChallengeHash(curve, power)), firstChallengeHashes[curveName][power]);

                    await assertNewAccumulator(fileName, curve, power);

                    // A file in memory has the same content
                    const mem = {type: "mem"};
                    const hashMem = await snarkjs.powersOfTau.newAccumulator(curve, power, mem);

                    assert.equal(toHex(hashMem), firstChallengeHashes[curveName][power]);
                    assert(Buffer.from(mem.data.buffer, mem.data.byteOffset, mem.data.byteLength).equals(fs.readFileSync(fileName)));
                });
            }

            it("the hash is the same where the blake2b of Node.js is not used", async () => {
                // In a browser the hasher is the JavaScript one
                const browser = process.browser;
                process.browser = true;
                try {
                    assert.equal(toHex(ptauUtils.computeFirstChallengeHash(curve, 17)), firstChallengeHashes[curveName][17]);
                } finally {
                    process.browser = browser;
                }
            });

            // The hash of the first challenge is not calculated for the usual powers: it is taken from a table
            it("the table of hashes of the first challenge has the ones that are calculated", async () => {
                assert.deepEqual(Object.keys(firstChallengeTable[curveName]).map(Number), Array.from({length: 28}, (_, i) => i + 1));

                for (let power=1; power<=28; power++) {
                    const hash = ptauUtils.calculateFirstChallengeHash(curve, power);
                    assert.equal(hash.constructor, Uint8Array);
                    assert.equal(hash.length, 64);
                    assert.equal(toHex(hash), firstChallengeTable[curveName][power]);

                    // The big ones take minutes to calculate
                    if (power <= 16) assert.equal(toHex(ptauUtils.computeFirstChallengeHash(curve, power)), toHex(hash), `power ${power}`);
                }
            });

            it("the hash of the first challenge of a power that is not in the table is calculated", async () => {
                assert.equal(Object.prototype.hasOwnProperty.call(firstChallengeTable[curveName], 0), false);
                assert.equal(toHex(ptauUtils.calculateFirstChallengeHash(curve, 0)), toHex(ptauUtils.computeFirstChallengeHash(curve, 0)));
            });
        });
    }

    it("the fast blake2b hashes as the JavaScript one", async () => {
        const data = new Uint8Array(300000);
        for (let i=0; i<data.length; i++) data[i] = (i*31 + (i >> 8)) & 0xFF;

        // Lengths around the block of blake2b, that is 128 bytes
        for (const lengths of [[], [0], [1], [127], [128], [129], [64, 64, 1], [1000, 0, 299000], [300000]]) {
            const fast = misc.createFastBlake2b();
            const reference = blake2b.create({ dkLen: 64 });
            let o = 0;
            for (const len of lengths) {
                fast.update(data.subarray(o, o + len));
                reference.update(data.subarray(o, o + len));
                o += len;
            }
            const hash = fast.digest();

            assert.equal(hash.constructor, Uint8Array);
            assert.equal(toHex(hash), toHex(reference.digest()), `lengths ${lengths.join()}`);
        }
    });

    it("repeats a buffer", async () => {
        const buff = Uint8Array.from([1, 2, 3]);

        for (const n of [0, 1, 2, 3, 4, 5, 7, 8, 9, 1000]) {
            assert.deepEqual(misc.repeatBuffer(buff, n), points(buff, n), `${n} times`);
        }
        assert.equal(misc.repeatBuffer(new Uint8Array(0), 5).byteLength, 0);
    });
});
