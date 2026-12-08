import assert from "assert";
import path from "path";
import * as binFileUtils from "@iden3/binfileutils";
import { Scalar } from "ffjavascript";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";
import { assertValidPoints, assertCanonicalUncompressedPoints } from "../src/mpc_applykey.js";

// Buffer with the affine points G, 2G, ..., nG (little endian montgomery)
function buildValidPoints(G, n) {
    const sG = G.F.n8*2;
    const buff = new Uint8Array(n*sG);
    let P = G.g;
    for (let i=0; i<n; i++) {
        G.toRprLEM(buff, i*sG, P);
        P = G.add(P, G.g);
    }
    return buff;
}

// Affine point that fulfills the curve equation but does not belong to the subgroup of order r
function buildPointOutOfSubgroup(curve, G) {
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

// Adds q to the first base field element of the buffer, so that it represents the same value in a non canonical way
function addModulus(curve, buff) {
    const n8 = curve.F1.n8;
    const v = Scalar.add(Scalar.fromRprLE(buff, 0, n8), curve.q);
    assert(Scalar.bitLength(v) <= n8*8);
    Scalar.toRprLE(buff, 0, v, n8);
}

// The same for the base field element at the position pos of a buffer of uncompressed points (big endian, not montgomery)
function addModulusBE(curve, buff, pos) {
    const n8 = curve.F1.n8;
    const v = Scalar.add(Scalar.fromRprBE(buff, pos, n8), curve.q);
    assert(Scalar.bitLength(v) <= n8*8);
    Scalar.toRprBE(buff, pos, v, n8);
}

// Overwrites the y coordinate of a point with its x coordinate, so that the point is not in the curve anymore
function corruptPoint(data, pos, sF) {
    data.copyWithin(pos + sF, pos, pos + sF);
}

async function getSections(memFile, type, maxVersion) {
    const {fd, sections} = await binFileUtils.readBinFile(memFile, type, maxVersion);
    await fd.close();
    return sections;
}

function cloneMemFile(memFile) {
    return {type: "mem", data: memFile.data.slice()};
}

describe("Ceremony points validation", function () {
    this.timeout(1000000000);

    for (const curveName of ["bn128", "bls12381"]) {
        describe(`assertValidPoints ${curveName}`, () => {
            let curve;

            before( async () => {
                curve = await getCurveFromName(curveName);
            });
            after( async () => {
                await curve.terminate();
            });

            for (const groupName of ["G1", "G2"]) {
                it (`${groupName}: should accept the points of the group and the point at infinity`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const buff = buildValidPoints(G, 100);
                    buff.fill(0, 7*sG, 8*sG);

                    await assertValidPoints(curve, groupName, buff, "test");
                });

                it (`${groupName}: should reject a point that is not in the curve`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const buff = buildValidPoints(G, 100);
                    corruptPoint(buff, 42*sG, G.F.n8);

                    await assert.rejects(assertValidPoints(curve, groupName, buff, "test"), /test: Point 42 is not valid. It is not in the curve/);
                });

                it (`${groupName}: should reject a point with a non canonical coordinate`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const buff = buildValidPoints(G, 100);
                    addModulus(curve, buff.subarray(42*sG, 43*sG));

                    await assert.rejects(assertValidPoints(curve, groupName, buff, "test"), /test: Point 42 is not valid. It has a non canonical coordinate/);
                });

                it (`${groupName}: should reject a point of the curve that is not in the subgroup of order r`, async function () {
                    const G = curve[groupName];
                    // All the points of the curve are in the subgroup when there is no cofactor
                    if (!G.cofactor) this.skip();

                    const sG = G.F.n8*2;
                    const buff = buildValidPoints(G, 100);
                    buff.set(buildPointOutOfSubgroup(curve, G), 42*sG);

                    await assert.rejects(assertValidPoints(curve, groupName, buff, "test"), /test: Point 42 is not valid. It is not in the subgroup of order r/);
                });
            }
        });

        // The points of the challenge files are uncompressed: big endian and not in montgomery form
        describe(`assertCanonicalUncompressedPoints ${curveName}`, () => {
            let curve;

            before( async () => {
                curve = await getCurveFromName(curveName);
            });
            after( async () => {
                await curve.terminate();
            });

            for (const groupName of ["G1", "G2"]) {
                it (`${groupName}: should accept the points in the canonical form and the point at infinity`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const buffLEM = buildValidPoints(G, 100);
                    // The point at infinity as snarkjs writes it: all the bytes are zero
                    buffLEM.fill(0, 7*sG, 8*sG);
                    const buff = await G.batchLEMtoU(buffLEM);
                    assert(buff.subarray(7*sG, 8*sG).every((b) => b == 0));
                    // The point at infinity as other implementations write it: only the flag is set
                    buff.fill(0, 9*sG, 10*sG);
                    buff[9*sG] = 0x40;

                    assertCanonicalUncompressedPoints(curve, groupName, buff, "test");
                    await assertValidPoints(curve, groupName, await G.batchUtoLEM(buff), "test");
                });

                it (`${groupName}: should reject a point with a non canonical coordinate`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const valid = await G.batchLEMtoU(buildValidPoints(G, 100));

                    // Every base field element of the point: two in G1 and four in G2
                    for (let pos=0; pos<sG; pos+=curve.F1.n8) {
                        const buff = valid.slice();
                        addModulusBE(curve, buff, 42*sG + pos);

                        assert.throws(() => assertCanonicalUncompressedPoints(curve, groupName, buff, "test"), /test: Point 42 is not valid. It has a non canonical coordinate/);
                    }
                });

                it (`${groupName}: should reject the flag of the point at infinity with something else set`, async () => {
                    const G = curve[groupName];
                    const sG = G.F.n8*2;
                    const valid = await G.batchLEMtoU(buildValidPoints(G, 100));

                    const modifications = [
                        (buff) => { buff[42*sG] |= 0x40; },                                     // In a point that is not the infinity
                        (buff) => { buff.fill(0, 42*sG, 43*sG); buff[42*sG] = 0xC0; },          // With another flag
                        (buff) => { buff.fill(0, 42*sG, 43*sG); buff[42*sG] = 0x41; },          // With another bit of the first byte
                        (buff) => { buff.fill(0, 42*sG, 43*sG); buff[42*sG] = 0x40; buff[43*sG - 1] = 1; },     // With the last byte
                    ];
                    for (const modify of modifications) {
                        const buff = valid.slice();
                        modify(buff);

                        assert.throws(() => assertCanonicalUncompressedPoints(curve, groupName, buff, "test"), /test: Point 42 is not valid. It has a non canonical coordinate/);
                    }
                });
            }
        });
    }

    describe("Contributions to a file with points that are not valid", () => {
        let curve;
        let sG1;
        let sG2;
        const ptau = {type: "mem"};
        const ptauChallenge = {type: "mem"};
        const zkey = {type: "mem"};
        const bellmanChallenge = {type: "mem"};

        before( async () => {
            curve = await getCurveFromName("bn128");
            sG1 = curve.G1.F.n8*2;
            sG2 = curve.G2.F.n8*2;

            await snarkjs.powersOfTau.newAccumulator(curve, 4, ptau);
            await snarkjs.powersOfTau.exportChallenge(ptau, ptauChallenge);

            const ptauFinal = path.join("test", "plonk_circuit", "powersOfTau15_final.ptau");
            await snarkjs.zKey.newZKey(path.join("test", "groth16", "circuit.r1cs"), ptauFinal, zkey);
            await snarkjs.zKey.exportBellman(zkey, bellmanChallenge);
        });
        after( async () => {
            await curve.terminate();
        });

        it ("powersoftau contribute should accept a valid file", async () => {
            await snarkjs.powersOfTau.contribute(ptau, {type: "mem"}, "C1", "Entropy1");
        });

        it ("powersoftau contribute should reject a tauG1 point that is not valid", async () => {
            const sections = await getSections(ptau, "ptau", 1);
            const modified = cloneMemFile(ptau);
            corruptPoint(modified.data, sections[2][0].p + 3*sG1, sG1/2);

            await assert.rejects(snarkjs.powersOfTau.contribute(modified, {type: "mem"}, "C1", "Entropy1"), /tauG1: Point 3 is not valid/);
        });

        it ("powersoftau contribute should reject a tauG2 point that is not valid", async () => {
            const sections = await getSections(ptau, "ptau", 1);
            const modified = cloneMemFile(ptau);
            modified.data.set(buildPointOutOfSubgroup(curve, curve.G2), sections[3][0].p + 5*sG2);

            await assert.rejects(snarkjs.powersOfTau.contribute(modified, {type: "mem"}, "C1", "Entropy1"), /tauG2: Point 5 is not valid. It is not in the subgroup of order r/);
        });

        it ("powersoftau challenge contribute should accept a valid file", async () => {
            await snarkjs.powersOfTau.challengeContribute(curve, ptauChallenge, {type: "mem"}, "Entropy1");
        });

        it ("powersoftau challenge contribute should reject a tauG1 point that is not valid", async () => {
            const modified = cloneMemFile(ptauChallenge);
            // The challenge starts with a hash of 64 bytes followed by the tauG1 points
            corruptPoint(modified.data, 64 + 3*sG1, sG1/2);

            await assert.rejects(snarkjs.powersOfTau.challengeContribute(curve, modified, {type: "mem"}, "Entropy1"), /tauG1: Point 3 is not valid/);
        });

        it ("powersoftau challenge contribute should reject a tauG1 point with a non canonical coordinate", async () => {
            const modified = cloneMemFile(ptauChallenge);
            // The y coordinate of the point 3
            addModulusBE(curve, modified.data, 64 + 3*sG1 + sG1/2);

            await assert.rejects(snarkjs.powersOfTau.challengeContribute(curve, modified, {type: "mem"}, "Entropy1"), /tauG1: Point 3 is not valid. It has a non canonical coordinate/);
        });

        it ("zkey contribute should accept a valid file", async () => {
            await snarkjs.zKey.contribute(zkey, {type: "mem"}, "C1", "Entropy1");
        });

        for (const [idSection, sectionName] of [[8, "L Section"], [9, "H Section"]]) {
            it (`zkey contribute should reject a point of the ${sectionName} that is not valid`, async () => {
                const sections = await getSections(zkey, "zkey", 2);
                const modified = cloneMemFile(zkey);
                corruptPoint(modified.data, sections[idSection][0].p + 3*sG1, sG1/2);

                await assert.rejects(snarkjs.zKey.contribute(modified, {type: "mem"}, "C1", "Entropy1"), new RegExp(`${sectionName}: Point 3 is not valid`));
            });
        }

        it ("zkey contribute should reject a delta point that is not valid", async () => {
            const sections = await getSections(zkey, "zkey", 2);
            const modified = cloneMemFile(zkey);
            // Groth16 header: n8q, q, n8r, r, nVars, nPublic, domainSize, alpha1, beta1, beta2, gamma2, delta1, delta2
            const posDelta1 = sections[2][0].p + 4 + curve.F1.n8 + 4 + curve.Fr.n8 + 3*4 + 2*sG1 + 2*sG2;
            corruptPoint(modified.data, posDelta1, sG1/2);

            await assert.rejects(snarkjs.zKey.contribute(modified, {type: "mem"}, "C1", "Entropy1"), /vk_delta_1: Point 0 is not valid/);
        });

        it ("zkey bellman contribute should accept a valid file", async () => {
            await snarkjs.zKey.bellmanContribute(curve, bellmanChallenge, {type: "mem"}, "Entropy1");
        });

        it ("zkey bellman contribute should reject a point of the H section that is not valid", async () => {
            const modified = cloneMemFile(bellmanChallenge);
            // alpha1, beta1, beta2, gamma2, delta1, delta2, nIC, IC points, nH, H points
            const posNIC = 3*sG1 + 3*sG2;
            const nIC = new DataView(modified.data.buffer, modified.data.byteOffset).getUint32(posNIC, false);
            const posH = posNIC + 4 + nIC*sG1 + 4;
            corruptPoint(modified.data, posH + 3*sG1, sG1/2);

            await assert.rejects(snarkjs.zKey.bellmanContribute(curve, modified, {type: "mem"}, "Entropy1"), /H: Point 3 is not valid/);
        });

        it ("zkey bellman contribute should reject a point of the H section with a non canonical coordinate", async () => {
            const modified = cloneMemFile(bellmanChallenge);
            const posNIC = 3*sG1 + 3*sG2;
            const nIC = new DataView(modified.data.buffer, modified.data.byteOffset).getUint32(posNIC, false);
            const posH = posNIC + 4 + nIC*sG1 + 4;
            // The y coordinate of the point 3
            addModulusBE(curve, modified.data, posH + 3*sG1 + sG1/2);

            await assert.rejects(snarkjs.zKey.bellmanContribute(curve, modified, {type: "mem"}, "Entropy1"), /H: Point 3 is not valid. It has a non canonical coordinate/);
        });

        for (const pointName of ["delta1", "delta2"]) {
            it (`zkey bellman contribute should reject a ${pointName} point with a non canonical coordinate`, async () => {
                const modified = cloneMemFile(bellmanChallenge);
                // alpha1, beta1, beta2, gamma2, delta1, delta2. The y coordinate is the second half of the point
                const posY = (pointName == "delta1") ? 2*sG1 + 2*sG2 + sG1/2 : 3*sG1 + 2*sG2 + sG2/2;
                addModulusBE(curve, modified.data, posY);

                await assert.rejects(snarkjs.zKey.bellmanContribute(curve, modified, {type: "mem"}, "Entropy1"), new RegExp(`${pointName}: Point 0 is not valid. It has a non canonical coordinate`));
            });
        }
    });
});
