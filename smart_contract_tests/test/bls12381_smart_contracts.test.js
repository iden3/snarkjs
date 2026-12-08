/* global BigInt */
import { expect } from "chai";

import path from "path";
import hardhat from "hardhat";
const { ethers, run } = hardhat;

import * as snarkjs from "snarkjs";

import fs from "fs";

import { hasEIP2537, word, fp } from "./utils/bls12381.js";
import { proveWithAliasedPublicSignal } from "./utils/aliasing.js";

// Verifier contracts for the BLS12-381 curve. They use the precompiled contracts of
// EIP-2537, so they need the Prague hardfork (see hardhat.config.cjs).
describe("BLS12-381 smart contracts test suite", function () {
    this.timeout(1000000000);

    const dir = path.join("..", "test", "bls12381");
    const ptauFilename = path.join(dir, "powersOfTau10_final.ptau");

    // Load all the templates, as the cli does. The one for the curve of the zkey is selected
    // when the verifier is exported.
    const templates = {};
    for (const fileName of fs.readdirSync("../templates")) {
        const m = fileName.match(/^verifier_([a-z0-9]+)_([a-z0-9]+)\.sol\.ejs$/);
        if (!m) continue;
        templates[`${m[1]}_${m[2]}`] = fs.readFileSync(path.join("../templates", fileName), "utf8");
    }

    const circuits = [
        { name: "circuit_1pub", input: { a: 11, b: 2 }, nPublic: 1 },
        { name: "circuit_4pub", input: { a: 1, b: 2, c: 3 }, nPublic: 4 },
        { name: "circuit_0pub", input: { a: 5, b: 3 }, nPublic: 0 },
    ];

    // For each protocol: how to build a proof and where the points and the evaluations are in
    // the arguments of verifyProof. The contracts are written in the same files, and have
    // the same names, as the bn128 ones.
    const protocols = {
        groth16: {
            contractName: "Groth16Verifier",
            fileName: path.join("contracts", "groth16.sol"),
            setup: async (r1cs, zkey) => {
                // A key can not be exported from a zkey that has no contributions
                const zkey0 = { type: "mem" };
                await snarkjs.zKey.newZKey(r1cs, ptauFilename, zkey0);
                await snarkjs.zKey.contribute(zkey0, zkey, "Test", "Entropy");
            },
            prove: (zkey, wtns) => snarkjs.groth16.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.groth16.verify(vk, pub, proof),
            exportCallData: (proof, pub) => snarkjs.groth16.exportSolidityCallData(proof, pub),
            // verifyProof(A, B, C, pubSignals)
            g1Points: [{ arg: 0, offset: 0, name: "A" }, { arg: 2, offset: 0, name: "C" }],
            g2Points: [{ arg: 1, offset: 0, name: "B" }],
            evaluations: [],
        },
        plonk: {
            contractName: "PlonkVerifier",
            fileName: path.join("contracts", "plonk.sol"),
            setup: (r1cs, zkey) => snarkjs.plonk.setup(r1cs, ptauFilename, zkey),
            prove: (zkey, wtns) => snarkjs.plonk.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.plonk.verify(vk, pub, proof),
            exportCallData: (proof, pub) => snarkjs.plonk.exportSolidityCallData(proof, pub),
            // verifyProof(proof, pubSignals): 9 points and 6 evaluations
            g1Points: ["A", "B", "C", "Z", "T1", "T2", "T3", "Wxi", "Wxiw"].map((name, i) => ({ arg: 0, offset: i * 4, name })),
            g2Points: [],
            evaluations: ["a", "b", "c", "s1", "s2", "zw"].map((name, i) => ({ arg: 0, offset: 36 + i, name })),
        },
        fflonk: {
            contractName: "FflonkVerifier",
            fileName: path.join("contracts", "fflonk.sol"),
            setup: (r1cs, zkey) => snarkjs.fflonk.setup(r1cs, ptauFilename, zkey),
            prove: (zkey, wtns) => snarkjs.fflonk.prove(zkey, wtns),
            verify: (vk, pub, proof) => snarkjs.fflonk.verify(vk, pub, proof),
            exportCallData: (proof, pub) => snarkjs.fflonk.exportSolidityCallData(pub, proof),
            // verifyProof(proof, pubSignals): 4 points and 16 evaluations
            g1Points: ["C1", "C2", "W1", "W2"].map((name, i) => ({ arg: 0, offset: i * 4, name })),
            g2Points: [],
            evaluations: ["ql", "qr", "qm", "qo", "qc", "s1", "s2", "s3", "a", "b", "c", "z", "zw", "t1w", "t2w", "inv"]
                .map((name, i) => ({ arg: 0, offset: 16 + i, name })),
        },
    };

    let curve;

    before(async () => {
        await fs.promises.mkdir("contracts", { recursive: true });
        curve = await snarkjs.curves.getCurveFromName("bls12381");
    });

    after(async () => {
        await curve.terminate();
    });

    // Builds a proof, deploys its verifier and returns the arguments to call it
    async function deployVerifier(protocol, circuit) {
        const r1csFilename = path.join(dir, circuit.name + ".r1cs");
        const wasmFilename = path.join(dir, circuit.name + ".wasm");

        const zkey = { type: "mem" };
        await protocol.setup(r1csFilename, zkey);

        const wtns = { type: "mem" };
        await snarkjs.wtns.calculate(circuit.input, wasmFilename, wtns);

        const { proof, publicSignals } = await protocol.prove(zkey, wtns);

        const vKey = await snarkjs.zKey.exportVerificationKey(zkey);
        expect(vKey.curve).to.be.equal("bls12381");
        expect(await protocol.verify(vKey, publicSignals, proof)).to.be.equal(true);

        // Generate the verifier from the template for this protocol and curve
        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkey, templates);
        fs.writeFileSync(protocol.fileName, verifierCode, "utf-8");

        await run("compile");

        const VerifierFactory = await ethers.getContractFactory(protocol.contractName);
        const contract = await VerifierFactory.deploy();

        // The arguments of the call are the ones that the cli gives
        const args = JSON.parse("[" + await protocol.exportCallData(proof, publicSignals) + "]");

        return { contract, args, publicSignals, zkey, wtns };
    }

    const clone = (args) => JSON.parse(JSON.stringify(args));
    const toBigInt = (w) => BigInt(w);
    const setWords = (args, { arg, offset }, words) => {
        for (let i = 0; i < words.length; i++) args[arg][offset + i] = "0x" + words[i];
    };

    for (const protocolName of Object.keys(protocols)) {
        const protocol = protocols[protocolName];

        describe(protocolName, function () {
            for (const circuit of circuits) {
                describe(`${circuit.nPublic} public signals`, function () {
                    let contract;
                    let args;
                    let zkey;
                    let wtns;

                    before(async () => {
                        ({ contract, args, zkey, wtns } = await deployVerifier(protocol, circuit));
                    });

                    const verify = (a) => contract.verifyProof(...a);

                    if (!hasEIP2537) {
                        it("does not accept a valid proof without the EIP-2537 precompiles", async () => {
                            expect(await verify(args)).to.be.equal(false);
                        });
                        return;
                    }

                    it("accepts a valid proof", async () => {
                        expect(await verify(args)).to.be.equal(true);

                        // Gas of a transaction that verifies the proof. It is not estimated, as the
                        // verifier does not revert when it runs out of gas (see the next test)
                        const [signer] = await ethers.getSigners();
                        const tx = await signer.sendTransaction({
                            to: contract.address,
                            data: contract.interface.encodeFunctionData("verifyProof", args),
                            gasLimit: 3000000,
                        });
                        const receipt = await tx.wait();
                        console.log(`        gas used (transaction): ${receipt.gasUsed.toString()}`);
                    });

                    it("returns false, without reverting, when there is not enough gas", async () => {
                        // A precompiled contract that runs out of gas is a failed call, as it is
                        // when a point is not valid. Callers must give enough gas to the verifier.
                        expect(await contract.verifyProof(...args, { gasLimit: 150000 })).to.be.equal(false);
                    });

                    it("has the public signals array sized max(nPublic, 1)", async () => {
                        const pubArg = args[args.length - 1];
                        expect(pubArg.length).to.be.equal(Math.max(circuit.nPublic, 1));
                    });

                    if (circuit.nPublic > 0) {
                        it("rejects wrong public signals", async () => {
                            const last = args.length - 1;
                            for (let i = 0; i < circuit.nPublic; i++) {
                                const a = clone(args);
                                a[last][i] = "0x" + word(toBigInt(a[last][i]) + 1n);
                                expect(await verify(a), "public signal " + i).to.be.equal(false);
                            }
                        });

                        it("rejects aliased public signals", async () => {
                            // The same value plus the order of the scalar field
                            const last = args.length - 1;
                            for (let i = 0; i < circuit.nPublic; i++) {
                                const a = clone(args);
                                a[last][i] = "0x" + word(toBigInt(a[last][i]) + curve.r);
                                expect(await verify(a), "public signal " + i).to.be.equal(false);
                            }
                        });

                        if (protocolName != "groth16") {
                            it("rejects a proof made for a public signal that is not reduced", async () => {
                                // In these protocols the public signals are hashed to compute the
                                // challenges. This proof is made hashing the first public signal plus
                                // the order of the scalar field, and that is the public signal given.
                                const aliased = await proveWithAliasedPublicSignal(protocolName, zkey, wtns, 0);
                                const a = JSON.parse("[" + await protocol.exportCallData(aliased.proof, aliased.publicSignals) + "]");

                                expect(BigInt(a[a.length - 1][0]) >= curve.r).to.be.equal(true);
                                expect(await verify(a)).to.be.equal(false);
                            });
                        }
                    } else {
                        it("rejects a non zero value in the unused public signal", async () => {
                            const last = args.length - 1;
                            const a = clone(args);
                            a[last][0] = "0x" + word(1);
                            expect(await verify(a)).to.be.equal(false);
                        });
                    }

                    it("rejects a proof with a modified point", async () => {
                        for (const point of protocol.g1Points) {
                            // Another valid point of the group
                            const a = clone(args);
                            const o = curve.G1.toObject(curve.G1.toAffine(curve.G1.timesScalar(curve.G1.g, 1234567n)));
                            setWords(a, point, (fp(o[0]) + fp(o[1])).match(/.{64}/g));
                            expect(await verify(a), point.name + " replaced").to.be.equal(false);

                            // A coordinate changed: the point is not in the curve anymore
                            const b = clone(args);
                            b[point.arg][point.offset + 1] = "0x" + word(toBigInt(b[point.arg][point.offset + 1]) ^ 1n);
                            expect(await verify(b), point.name + " x changed").to.be.equal(false);
                        }

                        for (const point of protocol.g2Points) {
                            const a = clone(args);
                            const o = curve.G2.toObject(curve.G2.toAffine(curve.G2.timesScalar(curve.G2.g, 1234567n)));
                            setWords(a, point, (fp(o[0][0]) + fp(o[0][1]) + fp(o[1][0]) + fp(o[1][1])).match(/.{64}/g));
                            expect(await verify(a), point.name + " replaced").to.be.equal(false);

                            const b = clone(args);
                            b[point.arg][point.offset + 1] = "0x" + word(toBigInt(b[point.arg][point.offset + 1]) ^ 1n);
                            expect(await verify(b), point.name + " x changed").to.be.equal(false);
                        }
                    });

                    it("rejects a proof with a point that is not well encoded", async () => {
                        for (const point of protocol.g1Points) {
                            // The 16 top bytes of each coordinate must be zero
                            for (const w of [0, 2]) {
                                const a = clone(args);
                                a[point.arg][point.offset + w] = "0x" + word(toBigInt(a[point.arg][point.offset + w]) | (1n << 255n));
                                expect(await verify(a), point.name + " padding").to.be.equal(false);
                            }

                            // x + q is the same element of the base field, but it is not reduced
                            const a = clone(args);
                            const x = (toBigInt(a[point.arg][point.offset]) << 256n) + toBigInt(a[point.arg][point.offset + 1]);
                            setWords(a, point, fp(x + curve.q).match(/.{64}/g));
                            expect(await verify(a), point.name + " not reduced").to.be.equal(false);
                        }
                    });

                    it("rejects a proof with a point out of the group or the point at infinity", async () => {
                        for (const point of protocol.g1Points) {
                            // (0, 2) is in the curve but has order 3
                            const a = clone(args);
                            setWords(a, point, (fp(0) + fp(2)).match(/.{64}/g));
                            expect(await verify(a), point.name + " order 3").to.be.equal(false);

                            const b = clone(args);
                            setWords(b, point, (fp(0) + fp(0)).match(/.{64}/g));
                            expect(await verify(b), point.name + " infinity").to.be.equal(false);
                        }
                    });

                    if (protocol.evaluations.length > 0) {
                        it("rejects a proof with a modified evaluation", async () => {
                            for (const evaluation of protocol.evaluations) {
                                const a = clone(args);
                                const v = toBigInt(a[evaluation.arg][evaluation.offset]);
                                a[evaluation.arg][evaluation.offset] = "0x" + word((v + 1n) % curve.r);
                                expect(await verify(a), evaluation.name + " changed").to.be.equal(false);

                                // The same value plus the order of the scalar field
                                const b = clone(args);
                                b[evaluation.arg][evaluation.offset] = "0x" + word(v + curve.r);
                                expect(await verify(b), evaluation.name + " aliased").to.be.equal(false);
                            }
                        });
                    }
                });
            }
        });
    }
});
