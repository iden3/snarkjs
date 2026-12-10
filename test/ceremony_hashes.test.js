import assert from "assert";
import path from "path";

import * as snarkjs from "../main.js";
import * as binFileUtils from "@iden3/binfileutils";
import { blake2b } from "@noble/hashes/blake2b";
import { getCurveFromName } from "../src/curves.js";
import * as ptauUtils from "../src/powersoftau_utils.js";
import * as misc from "../src/misc.js";

describe("Hashes of the ceremonies", function () {
    this.timeout(1000000000);

    const toHex = (buff) => Buffer.from(buff).toString("hex");

    describe("powers of tau", function () {
        // A ceremony of power 5 with two beacons, that are deterministic. The hashes were calculated
        // when every hasher was the JavaScript blake2b.
        const beacons = [
            ["b1", "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", 10],
            ["b2", "202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f", 10],
        ];
        const expected = {
            bn128: {
                responseHashes: [
                    "7522b97e9b2914ecd5289c28ec7317fa42254903cdd714d8efd18cd96f5a835e19f024b1e8a4e9e1bdc6814fd5c3330085804d35eda6b028a62baa14d76ecd2d",
                    "8e64d00466c30d1fc91f3180fe87957b3497137b6a608fe7f2ff451b3ab04656ed780e733d0564113c3aa5735ed1099258733ae30a3d356f5e778dd82b6648c8",
                ],
                nextChallenges: [
                    "92b10091135b8f6f3adba5a88d6302359f33a2d2f07545a50489e23f6f8a54cc4b25cd62ae61ccf34023bc3fa54d5cd7879934ab010a8e3b05154d1aa3e7900f",
                    "6f8ed84a7d1c50680c47ce8ff5164faa6e906a0ab38ba3f944c32ee4be27e42b0ebd6372c9678185bf43a14fc696e48fdbbfb1f6b9ad8c5ca63082abfb3c7755",
                ],
            },
            bls12381: {
                responseHashes: [
                    "96e09d21fe990a6fc0dd3ad06e6de7f6187ae7bad2d8be4c3769a72abf819027f6fed777eb8d0c28b8271b63e2879ec66d0be81007c389300e0c6ef0fdeb5fa9",
                    "73f86ea52f8b02b97fc32fad7ffe24fa390b55100ba4789c29e2529ab575987b83804177605bedc8dcd958cbb298b080c646b9cf9e0ac5424a469901ae70186a",
                ],
                nextChallenges: [
                    "3e6dbd39ae19599fdaf69fc479461fb82d1538477c9bb1a1a98f8129490b35337fb3c9065885d5b287961f81cf183b1da55b7bbf67fc84c7ad1c2fb779e32027",
                    "a900bd8a3fdd1db6b155af1a4679b06a9993194c82ee62c861c3a2585a757e47d733aaed37340a5af81fc06d9acb550b80e06ecb063ccf9e8480627ff02c7cc8",
                ],
            },
        };

        for (const curveName of ["bn128", "bls12381"]) {
            describe(curveName, function () {
                const power = 5;
                let curve;

                // The files of the ceremony: new, after each beacon
                const ptaus = [{type: "mem"}, {type: "mem"}, {type: "mem"}];
                const challenge = {type: "mem"};
                const response = {type: "mem"};
                const imported = {type: "mem"};

                async function readContributions(ptau) {
                    const {fd, sections} = await binFileUtils.readBinFile(ptau, "ptau", 1);
                    try {
                        return await ptauUtils.readContributions(fd, curve, sections);
                    } finally {
                        await fd.close();
                    }
                }

                before(async () => {
                    curve = await getCurveFromName(curveName);
                });

                after(async () => {
                    await curve.terminate();
                });

                it("the beacons give the same response and challenge hashes", async () => {
                    await snarkjs.powersOfTau.newAccumulator(curve, power, ptaus[0]);

                    for (let i=0; i<beacons.length; i++) {
                        const responseHash = await snarkjs.powersOfTau.beacon(ptaus[i], ptaus[i+1], ...beacons[i]);

                        assert.equal(toHex(responseHash), expected[curveName].responseHashes[i]);
                    }

                    const contributions = await readContributions(ptaus[2]);

                    assert.equal(contributions.length, 2);
                    // The response hash is read from the state of the hasher that the file stores
                    assert.deepEqual(contributions.map((c) => toHex(c.responseHash)), expected[curveName].responseHashes);
                    assert.deepEqual(contributions.map((c) => toHex(c.nextChallenge)), expected[curveName].nextChallenges);
                });

                it("the file verifies", async () => {
                    assert.equal(await snarkjs.powersOfTau.verify(ptaus[2]), true);
                });

                it("the exported challenge has the hash of the last contribution", async () => {
                    const challengeHash = await snarkjs.powersOfTau.exportChallenge(ptaus[2], challenge);

                    assert.equal(toHex(challengeHash), expected[curveName].nextChallenges[1]);
                    assert.equal(toHex(blake2b(challenge.data, { dkLen: 64 })), expected[curveName].nextChallenges[1]);
                });

                it("a response to the challenge is imported with the hash of its file", async () => {
                    await snarkjs.powersOfTau.challengeContribute(curve, challenge, response, "Entropy");

                    const nextChallenge = await snarkjs.powersOfTau.importResponse(ptaus[2], response, imported, "c3", true);

                    const contributions = await readContributions(imported);

                    assert.equal(contributions.length, 3);
                    // The response hash is the hash of the response file
                    assert.equal(toHex(contributions[2].responseHash), toHex(blake2b(response.data, { dkLen: 64 })));
                    assert.equal(toHex(contributions[2].nextChallenge), toHex(nextChallenge));

                    assert.equal(await snarkjs.powersOfTau.verify(imported), true);
                });
            });
        }
    });

    describe("zkey", function () {
        after(async () => {
            // zkey new builds the curve of the powers of tau: finish its threads
            const curve = await getCurveFromName("bn128");
            await curve.terminate();
        });

        it("zkey new gives the same circuit hash", async () => {
            const zkey = {type: "mem"};

            const csHash = await snarkjs.zKey.newZKey(
                path.join("test", "circuit", "circuit.r1cs"),
                path.join("test", "plonk_circuit", "powersOfTau15_final.ptau"),
                zkey
            );

            assert.equal(csHash.constructor, Uint8Array);
            assert.equal(toHex(csHash), "39b7352fec62a7dfda0e4623ff3c25c1401bcf02925780f2f9940a76be79d299062e7dd1c2b5d16883309272df33f75d48faa9a1c630983b3f95a42328db9c16");
        });
    });

    describe("state of the response hasher that a contribution stores", function () {
        const data = new Uint8Array(1000);
        for (let i=0; i<data.length; i++) data[i] = (i*13 + 5) & 0xFF;

        // A hasher that behaves as if it had already hashed some bytes, without hashing them: the
        // counter of bytes is part of what blake2b hashes
        function hasherAfter(nBytes) {
            const hasher = blake2b.create({ dkLen: 64 });
            hasher.length = nBytes;
            return hasher;
        }

        function assertSameHasher(hasher, restored) {
            hasher.update(data.subarray(700));
            restored.update(data.subarray(700));
            assert.equal(toHex(restored.digest()), toHex(hasher.digest()));
        }

        it("is restored", async () => {
            for (const len of [0, 1, 127, 128, 129, 700]) {
                const hasher = blake2b.create({ dkLen: 64 });
                hasher.update(data.subarray(0, len));

                const partial = misc.toPartialHash(hasher);
                assert.equal(partial.byteLength, 216);

                assertSameHasher(hasher, misc.fromPartialHash(partial));
            }
        });

        it("keeps a counter of bytes of 64 bits", async () => {
            // The response of a ceremony of bn128 has more than 4 GB from the power 25
            for (const nBytes of [2**32 - 128, 2**32, 2**32 + 128, 3 * 2**32 + 1280, 12 * 2**32 + 128 * 12345]) {
                const hasher = hasherAfter(nBytes);
                hasher.update(data.subarray(0, 700));

                const partial = misc.toPartialHash(hasher);

                // 640 bytes are compressed and 60 wait in the buffer
                const view = new DataView(partial.buffer, partial.byteOffset, partial.byteLength);
                const compressed = nBytes + 640;
                assert.equal(view.getUint32(192, true), compressed % 2**32, `${nBytes} bytes`);
                assert.equal(view.getUint32(196, true), Math.floor(compressed / 2**32), `${nBytes} bytes`);
                assert.equal(view.getUint32(200, true), 60);

                assertSameHasher(hasher, misc.fromPartialHash(partial));
            }
        });
    });
});
