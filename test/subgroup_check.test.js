import assert from "assert";
import { ChaCha, Scalar } from "ffjavascript";

import { getCurveFromName } from "../src/curves.js";
import { assertValidPoints } from "../src/mpc_applykey.js";
import { repeatBuffer } from "../src/misc.js";
import { findPointOutOfSubgroupBls12381, buildBls12381Params } from "../src/subgroup_check.js";

// The subgroup check of BLS12-381 is done with endomorphisms. Here it is compared with the
// definition, r*P == 0, calculated point by point.
describe("Subgroup check of BLS12-381", function () {
    this.timeout(1000000000);

    // The parameter of the curve is u = -U
    const U = 0xd201000000010000n;

    // Prime factors of the cofactors that are small enough to build points of their order
    const smallPrimes = {
        G1: [3n, 11n, 10177n, 859267n, 52437899n],
        G2: [13n, 23n, 2713n, 11953n, 262069n],
    };

    let curve;

    before(async () => {
        curve = await getCurveFromName("bls12381");
    });

    after(async () => {
        await curve.terminate();
    });

    it("the parameters of the curve are the ones that the tests need", async () => {
        const u = -U;
        const h1 = Scalar.fromRprLE(curve.G1.cofactor, 0, curve.G1.cofactor.byteLength);
        const h2 = Scalar.fromRprLE(curve.G2.cofactor, 0, curve.G2.cofactor.byteLength);

        assert.equal(curve.r, u**4n - u**2n + 1n);
        assert.equal(curve.q, (u - 1n)**2n * curve.r / 3n + u);
        assert.equal(h1, (u - 1n)**2n / 3n);
        assert.equal(h2, (u**8n - 4n*u**7n + 5n*u**6n - 4n*u**4n + 6n*u**3n - 4n*u**2n - 4n*u + 13n) / 9n);

        // The cofactors have no common factor: h1 is the product of these primes
        let rest = h1;
        for (const l of smallPrimes.G1) {
            assert.equal(rest % l, 0n);
            while (rest % l == 0n) rest /= l;
            assert.notEqual(h2 % l, 0n);
        }
        assert.equal(rest, 1n);

        for (const l of smallPrimes.G2) assert.equal(h2 % l, 0n);
    });

    it("builds the constants of the endomorphisms", async () => {
        const F1 = curve.G1.F;
        const F2 = curve.G2.F;
        const params = buildBls12381Params(curve);

        assert(curve.Fr.eq(params.u, curve.Fr.e(U)));
        assert(curve.Fr.eq(params.u2, curve.Fr.e(U*U)));

        // beta^2 + beta + 1 == 0
        assert(F1.isZero(F1.add(F1.add(F1.square(params.beta), params.beta), F1.one)));

        // psi(g) == u*g, with u negative
        const conjugate = (a) => F2.op1("_conjugate", a);
        const g = curve.G2.gAffine;
        const psi = new Uint8Array(F2.n8*2);
        psi.set(F2.mul(params.cx, conjugate(g.subarray(0, F2.n8))), 0);
        psi.set(F2.neg(F2.mul(params.cyNeg, conjugate(g.subarray(F2.n8)))), F2.n8);
        assert(curve.G2.eq(psi, curve.G2.neg(curve.G2.timesScalar(g, U))));
    });

    it("does not accept another curve or group", async () => {
        await assert.rejects(findPointOutOfSubgroupBls12381({name: "bn128"}, "G2", new Uint8Array(0)), /Invalid curve bn128/);
        await assert.rejects(findPointOutOfSubgroupBls12381(curve, "Fr", new Uint8Array(0)), /Invalid group Fr/);
    });

    for (const groupName of ["G1", "G2"]) {
        describe(groupName, function () {
            const nValid = 500;

            let G;
            let F;
            let sG;
            let order;              // Number of points of the curve
            let rng;
            let valid;              // Buffer of points of the subgroup
            const invalid = [];     // Points of the curve that are not in the subgroup: [description, point]

            const inSubgroup = (P) => G.isZero(G.timesScalar(P, curve.r));
            const find = (buff) => findPointOutOfSubgroupBls12381(curve, groupName, buff);

            // A point of the curve, in general out of the subgroup: it is not multiplied by the cofactor
            function randomCurvePoint() {
                for (;;) {
                    const x = F.fromRng(rng);
                    const x3b = F.add(F.mul(F.square(x), x), G.b);
                    if (!F.isSquare(x3b)) continue;
                    const P = new Uint8Array(sG);
                    P.set(x, 0);
                    P.set(rng.nextBool() ? F.sqrt(x3b) : F.neg(F.sqrt(x3b)), F.n8);
                    return P;
                }
            }

            // A point of order l, for a prime l that divides the cofactor
            function pointOfOrder(l) {
                // The points of order a power of l may not be a cyclic group: take one of them and
                // multiply it by l until the next multiplication gives the point at infinity
                let rest = order;
                while (rest % l == 0n) rest /= l;
                let T;
                do {
                    T = G.toAffine(G.timesScalar(randomCurvePoint(), rest));
                } while (G.isZero(T));
                for (;;) {
                    const next = G.toAffine(G.timesScalar(T, l));
                    if (G.isZero(next)) return T;
                    T = next;
                }
            }

            before(async () => {
                G = curve[groupName];
                F = G.F;
                sG = F.n8*2;
                order = Scalar.fromRprLE(G.cofactor, 0, G.cofactor.byteLength) * curve.r;
                rng = new ChaCha([1, 2, 3, 4, 5, 6, 7, groupName == "G1" ? 1 : 2]);

                valid = await G.batchApplyKey(repeatBuffer(G.gAffine, nValid), curve.Fr.e(12345), curve.Fr.e(67890));

                for (let i=0; i<40; i++) invalid.push(["a random point of the curve", randomCurvePoint()]);
                for (const l of smallPrimes[groupName]) {
                    const T = pointOfOrder(l);
                    invalid.push([`a point of order ${l}`, T]);
                    invalid.push([`the double of a point of order ${l}`, G.toAffine(G.double(T))]);
                    invalid.push([`the generator plus a point of order ${l}`, G.toAffine(G.add(G.gAffine, T))]);
                    for (let i=0; i<3; i++) {
                        const P = valid.subarray((10 + i)*sG, (11 + i)*sG);
                        invalid.push([`a point of the subgroup plus a point of order ${l}`, G.toAffine(G.add(P, T))]);
                    }
                }
                // Points whose order divides the cofactor
                for (let i=0; i<10; i++) invalid.push(["a point multiplied by r", G.toAffine(G.timesScalar(randomCurvePoint(), curve.r))]);
            });

            it("the curve has h*r points", async () => {
                for (let i=0; i<3; i++) {
                    assert(G.isZero(G.timesScalar(randomCurvePoint(), order)));
                }
            });

            it("the points built for the test are points of the curve that are not in the subgroup", async () => {
                for (const [description, P] of invalid) {
                    assert(G.op1Bool("_inCurveAffine", P), description);
                    assert(!G.isZero(P), description);
                    assert(!inSubgroup(P), description);
                }
            });

            it("accepts the points of the subgroup", async () => {
                for (let i=0; i<nValid; i += 50) assert(inSubgroup(valid.subarray(i*sG, (i + 1)*sG)));

                assert.equal(await find(valid), -1);
                assert.equal(await find(valid.subarray(0, sG)), -1);
                assert.equal(await find(valid.subarray(0, 13*sG)), -1);
                assert.equal(await find(G.gAffine), -1);
                assert.equal(await find(new Uint8Array(0)), -1);
            });

            it("accepts the point at infinity", async () => {
                const buff = valid.slice();
                buff.fill(0, 7*sG, 8*sG);
                buff.fill(0, (nValid - 1)*sG, nValid*sG);

                assert.equal(await find(buff), -1);
                assert.equal(await find(new Uint8Array(sG)), -1);
            });

            it("rejects every point that is not in the subgroup", async () => {
                for (const [description, P] of invalid) {
                    assert.equal(await find(P), 0, description);
                }

                // All of them in one buffer, after a point of the subgroup
                const buff = new Uint8Array((invalid.length + 1)*sG);
                buff.set(G.gAffine, 0);
                invalid.forEach(([, P], i) => buff.set(P, (i + 1)*sG));
                for (let i=0; i<invalid.length; i++) {
                    assert.equal(await find(buff.subarray(i*sG)), i == 0 ? 1 : 0, invalid[i][0]);
                }
            });

            it("returns the index of the first point that is not in the subgroup", async () => {
                for (let k=0; k<25; k++) {
                    const buff = valid.slice();
                    let first = nValid;
                    for (let j=0; j<=k%3; j++) {
                        const pos = rng.nextU32() % nValid;
                        buff.set(invalid[(k*7 + j*13) % invalid.length][1], pos*sG);
                        first = Math.min(first, pos);
                    }
                    assert.equal(await find(buff), first);
                }

                // In the first and in the last position
                for (const pos of [0, nValid - 1]) {
                    const buff = valid.slice();
                    buff.set(invalid[0][1], pos*sG);
                    assert.equal(await find(buff), pos);
                }
            });

            it("decides as r*P == 0 for every point of a buffer", async () => {
                const n = 150;
                const buff = valid.slice(0, n*sG);
                for (let i=0; i<n; i++) {
                    if (rng.nextU32() % 3 == 0) buff.set(invalid[rng.nextU32() % invalid.length][1], i*sG);
                }

                let nOut = 0;
                for (let i=0; i<n; i++) {
                    const P = buff.subarray(i*sG, (i + 1)*sG);
                    const expected = inSubgroup(P);
                    if (!expected) nOut++;
                    assert.equal(await find(P) == -1, expected, `point ${i}`);
                }
                assert(nOut > 20);
            });

            it("assertValidPoints rejects the points with the test of the curve", async () => {
                const buff = valid.slice(0, 100*sG);
                await assertValidPoints(curve, groupName, buff, "test");

                for (const i of [3, 50, 99]) {
                    const [description, P] = invalid[(i*5) % invalid.length];
                    const modified = buff.slice();
                    modified.set(P, i*sG);
                    await assert.rejects(
                        assertValidPoints(curve, groupName, modified, "test"),
                        new RegExp(`test: Point ${i} is not valid. It is not in the subgroup of order r`),
                        description
                    );
                }
            });
        });
    }
});
