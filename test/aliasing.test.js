/* global BigInt */
import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";
import path from "path";
import assert from "assert";

// The verifiers must accept only one representation of a proof and of its public signals.
// If two different sets of numbers are the same for a verifier, something that depends on
// those numbers being unique (a nullifier, the hash of a proof...) can be broken.
describe("Aliasing in the verifiers", function () {
    this.timeout(1000000000);

    // In both circuits the public signals are [d, a, b, c], and c is zero with these inputs
    const input = { a: 1, b: 2, c: 0 };

    const curves = {
        bn128: {
            ptau: path.join("test", "plonk_circuit", "powersOfTau15_final.ptau"),
            r1cs: path.join("test", "circuit2", "circuit.r1cs"),
            wasm: path.join("test", "circuit2", "circuit_js", "circuit.wasm"),
        },
        bls12381: {
            ptau: path.join("test", "bls12381", "powersOfTau10_final.ptau"),
            r1cs: path.join("test", "bls12381", "circuit_4pub.r1cs"),
            wasm: path.join("test", "bls12381", "circuit_4pub.wasm"),
        },
    };

    // Where the points and the evaluations of the proof of each protocol are
    const protocols = {
        groth16: {
            setup: async (c, zkey) => {
                // A key can not be exported from a zkey that has no contributions
                const zkey0 = { type: "mem" };
                await snarkjs.zKey.newZKey(c.r1cs, c.ptau, zkey0);
                await snarkjs.zKey.contribute(zkey0, zkey, "Test", "Entropy");
            },
            g1: ["pi_a", "pi_c"],
            g2: ["pi_b"],
            evaluations: [],
        },
        plonk: {
            setup: (c, zkey) => snarkjs.plonk.setup(c.r1cs, c.ptau, zkey),
            g1: ["A", "B", "C", "Z", "T1", "T2", "T3", "Wxi", "Wxiw"],
            g2: [],
            evaluations: ["eval_a", "eval_b", "eval_c", "eval_s1", "eval_s2", "eval_zw"],
        },
        fflonk: {
            setup: (c, zkey) => snarkjs.fflonk.setup(c.r1cs, c.ptau, zkey),
            g1: ["polynomials.C1", "polynomials.C2", "polynomials.W1", "polynomials.W2"],
            g2: [],
            evaluations: ["ql", "qr", "qm", "qo", "qc", "s1", "s2", "s3", "a", "b", "c", "z", "zw", "t1w", "t2w", "inv"]
                .map((name) => "evaluations." + name),
        },
    };

    const clone = (o) => JSON.parse(JSON.stringify(o));
    const get = (o, name) => name.split(".").reduce((a, k) => a[k], o);
    const set = (o, name, value) => {
        const keys = name.split(".");
        const last = keys.pop();
        keys.reduce((a, k) => a[k], o)[last] = value;
    };
    const add = (value, n) => (BigInt(value) + n).toString();
    const toStrings = (o) => (Array.isArray(o) ? o.map(toStrings) : o.toString());

    // A point of the curve that is not in the subgroup of order r, or null if all the points
    // of the curve are in it. The square roots are computed here (p = 3 mod 4 in both curves).
    function pointOutOfSubgroup(curve, G) {
        const p = curve.q;
        const mod = (a) => ((a % p) + p) % p;
        const pow = (b, e) => {
            let res = 1n;
            b = mod(b);
            while (e > 0n) {
                if (e & 1n) res = mod(res * b);
                b = mod(b * b);
                e >>= 1n;
            }
            return res;
        };
        const sqrt = (a) => {
            const root = pow(a, (p + 1n) / 4n);
            return mod(root * root) === mod(a) ? root : null;
        };
        const inv = (a) => pow(a, p - 2n);

        // Elements of the quadratic extension: a[0] + a[1]*u, with u^2 = -1
        const mul2 = (a, b) => [mod(a[0] * b[0] - a[1] * b[1]), mod(a[0] * b[1] + a[1] * b[0])];
        const add2 = (a, b) => [mod(a[0] + b[0]), mod(a[1] + b[1])];
        const sub2 = (a, b) => [mod(a[0] - b[0]), mod(a[1] - b[1])];
        const sqrt2 = (a) => {
            const norm = sqrt(a[0] * a[0] + a[1] * a[1]);
            if (norm === null) return null;
            for (const s of [norm, mod(-norm)]) {
                const x0 = sqrt(mod((a[0] + s) * inv(2n)));
                if ((x0 === null) || (x0 === 0n)) continue;
                const x = [x0, mod(a[1] * inv(2n * x0))];
                const square = mul2(x, x);
                if ((square[0] === mod(a[0])) && (square[1] === mod(a[1]))) return x;
            }
            return null;
        };

        // y^2 = x^3 + b, with b taken from the generator
        const g = G.toObject(G.toAffine(G.g));

        for (let i = 0n; i < 200n; i++) {
            let P;
            if (G === curve.G1) {
                const b = mod(g[1] * g[1] - g[0] * g[0] * g[0]);
                const y = sqrt(i * i * i + b);
                if (y === null) continue;
                P = [i, y, 1n];
            } else {
                const b = sub2(mul2(g[1], g[1]), mul2(mul2(g[0], g[0]), g[0]));
                const x = [i, 1n];
                const y = sqrt2(add2(mul2(mul2(x, x), x), b));
                if (y === null) continue;
                P = [x, y, [1n, 0n]];
            }

            // Multiplied by r, what is left is out of the subgroup of order r
            const T = G.timesScalar(G.fromObject(P), curve.r);
            if (!G.isZero(T)) return T;
        }

        return null;
    }

    for (const curveName of Object.keys(curves)) {
        describe(curveName, function () {
            let curve;

            before(async () => {
                curve = await getCurveFromName(curveName);
            });

            after(async () => {
                await curve.terminate();
            });

            it("has points out of the subgroup of order r in G2, and in G1 only in bls12381", async () => {
                assert.equal(pointOutOfSubgroup(curve, curve.G1) !== null, curveName == "bls12381");
                assert.equal(pointOutOfSubgroup(curve, curve.G2) !== null, true);
            });

            for (const protocolName of Object.keys(protocols)) {
                const protocol = protocols[protocolName];

                describe(protocolName, function () {
                    let vKey;
                    let proof;
                    let publicSignals;

                    // The verifiers are called without logger: they must return false, not throw
                    const verify = (pub, prf) => snarkjs[protocolName].verify(clone(vKey), pub, prf);

                    before(async () => {
                        const zkey = { type: "mem" };
                        await protocol.setup(curves[curveName], zkey);

                        const wtns = { type: "mem" };
                        await snarkjs.wtns.calculate(input, curves[curveName].wasm, wtns);

                        ({ proof, publicSignals } = await snarkjs[protocolName].prove(zkey, wtns));
                        vKey = await snarkjs.zKey.exportVerificationKey(zkey);
                    });

                    it("accepts the proof", async () => {
                        assert.equal(publicSignals.length, 4);
                        assert.equal(publicSignals[3], "0");
                        assert.equal(await verify(publicSignals, proof), true);
                    });

                    it("rejects public signals that are not reduced", async () => {
                        for (let i = 0; i < publicSignals.length; i++) {
                            for (const n of [curve.r, -curve.r]) {
                                const pub = publicSignals.slice();
                                pub[i] = add(pub[i], n);
                                assert.equal(await verify(pub, proof), false, `public signal ${i}`);
                            }
                        }
                    });

                    it("rejects a different number of public signals", async () => {
                        // The last public signal is zero: without it the result must not be the same
                        assert.equal(await verify(publicSignals.slice(0, -1), proof), false);
                        assert.equal(await verify([...publicSignals, "0"], proof), false);
                        assert.equal(await verify([], proof), false);
                    });

                    if (protocol.evaluations.length > 0) {
                        it("rejects evaluations that are not reduced", async () => {
                            for (const name of protocol.evaluations) {
                                const p = clone(proof);
                                set(p, name, add(get(p, name), curve.r));
                                assert.equal(await verify(publicSignals, p), false, name);
                            }
                        });
                    }

                    it("rejects points with coordinates that are not reduced", async () => {
                        for (const name of protocol.g1) {
                            for (const coordinate of [0, 1]) {
                                const p = clone(proof);
                                get(p, name)[coordinate] = add(get(p, name)[coordinate], curve.q);
                                assert.equal(await verify(publicSignals, p), false, name);
                            }
                        }

                        for (const name of protocol.g2) {
                            for (const coordinate of [0, 1]) {
                                for (const coef of [0, 1]) {
                                    const p = clone(proof);
                                    get(p, name)[coordinate][coef] = add(get(p, name)[coordinate][coef], curve.q);
                                    assert.equal(await verify(publicSignals, p), false, name);
                                }
                            }
                        }
                    });

                    it("rejects points that are not in affine coordinates", async () => {
                        // (x*z^2, y*z^3, z) is the same point for any z. Here z = 2.
                        for (const name of protocol.g1) {
                            const [x, y] = get(proof, name).map(BigInt);

                            const p = clone(proof);
                            set(p, name, toStrings([(x * 4n) % curve.q, (y * 8n) % curve.q, 2n]));
                            assert.equal(await verify(publicSignals, p), false, name);

                            const p2 = clone(proof);
                            set(p2, name, toStrings([x, y]));
                            assert.equal(await verify(publicSignals, p2), false, name + " without z");
                        }

                        for (const name of protocol.g2) {
                            const [x, y] = get(proof, name).map((c) => c.map(BigInt));

                            const p = clone(proof);
                            set(p, name, toStrings([x.map((c) => (c * 4n) % curve.q), y.map((c) => (c * 8n) % curve.q), [2n, 0n]]));
                            assert.equal(await verify(publicSignals, p), false, name);
                        }
                    });

                    it("rejects points that are not in the subgroup of order r", async () => {
                        const check = async (G, names) => {
                            const T = pointOutOfSubgroup(curve, G);
                            if (T === null) return;

                            for (const name of names) {
                                const P = G.fromObject(get(proof, name).map((c) => (Array.isArray(c) ? c.map(BigInt) : BigInt(c))));

                                const p = clone(proof);
                                set(p, name, toStrings(G.toObject(G.toAffine(G.add(P, T)))));
                                assert.equal(await verify(publicSignals, p), false, name);
                            }
                        };

                        await check(curve.G1, protocol.g1);
                        await check(curve.G2, protocol.g2);
                    });

                    it("rejects a proof that is not complete", async () => {
                        for (const name of [...protocol.g1, ...protocol.g2]) {
                            const p = clone(proof);
                            set(p, name, ["1", "2"]);
                            assert.equal(await verify(publicSignals, p), false, name);
                        }
                    });
                });
            }
        });
    }
});
