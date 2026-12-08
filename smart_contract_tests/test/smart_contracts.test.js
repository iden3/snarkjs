import { expect } from "chai";

import { buildBn128 } from "ffjavascript";
import path from "path";
import hardhat from "hardhat";
const { ethers, run } = hardhat;

import * as snarkjs from "snarkjs";

import fs from "fs";

import { proveWithAliasedPublicSignal } from "./utils/aliasing.js";

describe("Smart contracts test suite", function () {
    this.timeout(1000000000);

    const ptauFilename = path.join("../test", "plonk_circuit", "powersOfTau15_final.ptau");

    // Load templates
    const templates = {};
    templates.groth16_bn128 = fs.readFileSync(path.join("../templates", "verifier_groth16_bn128.sol.ejs"), "utf8");
    templates.plonk_bn128 = fs.readFileSync(path.join("../templates", "verifier_plonk_bn128.sol.ejs"), "utf8");
    templates.fflonk_bn128 = fs.readFileSync(path.join("../templates", "verifier_fflonk_bn128.sol.ejs"), "utf8");

    let verifierContract;
    let curve;

    before(async () => {
        await fs.promises.mkdir("contracts", {recursive: true});
        curve = await buildBn128();
    });

    after(async () => {
        await curve.terminate();
    });

    it("Groth16 smart contract 1 input", async () => {
        expect(await groth16Verify(
            path.join("../test", "groth16", "circuit.r1cs"),
            path.join("../test", "groth16", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Groth16 exportSolidityCallData output verifies on-chain", async () => {
        expect(await groth16VerifyViaExportedCallData(
            path.join("../test", "groth16", "circuit.r1cs"),
            path.join("../test", "groth16", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Groth16 smart contract 1 aliased input", async () => {
        expect(
            await groth16VerifyAliased(
                path.join("../test", "groth16", "circuit.r1cs"),
                path.join("../test", "groth16", "witness.wtns")
            )
        ).to.be.equal(false);
    });

    it("Groth16 smart contract 3 inputs", async () => {
        expect(await groth16Verify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Plonk smart contract 1 input", async () => {
        expect(await plonkVerify(
            path.join("../test", "plonk_circuit", "circuit.r1cs"),
            path.join("../test", "plonk_circuit", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Plonk exportSolidityCallData output verifies on-chain", async () => {
        expect(await plonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns"),
            { exportedCallData: true }
        )).to.be.equal(true);
    });

    it("Plonk smart contract 1 aliased input", async () => {
        expect(await plonkVerify(
            path.join("../test", "plonk_circuit", "circuit.r1cs"),
            path.join("../test", "plonk_circuit", "witness.wtns"),
            { aliased: true }
        )).to.be.equal(false);
    });

    it("Plonk smart contract 3 inputs", async () => {
        expect(await plonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Plonk smart contract 1 aliased input, with a proof made for the alias", async () => {
        expect(await plonkVerify(
            path.join("../test", "plonk_circuit", "circuit.r1cs"),
            path.join("../test", "plonk_circuit", "witness.wtns"),
            { aliasedInput: 0 }
        )).to.be.equal(false);
    });

    it("Plonk smart contract 3 inputs, 1 aliased, with a proof made for the alias", async () => {
        expect(await plonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns"),
            { aliasedInput: 2 }
        )).to.be.equal(false);
    });

    it("Fflonk smart contract 1 input", async () => {
        expect(await fflonkVerify(
            path.join("../test", "fflonk", "circuit.r1cs"),
            path.join("../test", "fflonk", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Fflonk exportSolidityCallData output verifies on-chain", async () => {
        expect(await fflonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns"),
            { exportedCallData: true }
        )).to.be.equal(true);
    });

    it("Fflonk smart contract 1 aliased input", async () => {
        expect(await fflonkVerify(
            path.join("../test", "fflonk", "circuit.r1cs"),
            path.join("../test", "fflonk", "witness.wtns"),
            { aliased: true }
        )).to.be.equal(false);
    });

    it("Fflonk smart contract 3 inputs", async () => {
        expect(await fflonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns")
        )).to.be.equal(true);
    });

    it("Fflonk smart contract without inputs", async () => {
        // The contract takes one public input, that is not used and must be zero
        const r1csFilename = path.join("../test", "circuit_nopublic", "circuit.r1cs");
        const wtns = { type: "mem" };
        await snarkjs.wtns.calculate({ a: 5, b: 3 }, path.join("../test", "circuit_nopublic", "circuit.wasm"), wtns);

        expect(await fflonkVerify(r1csFilename, wtns, { publicInputs: [0] })).to.be.equal(true);
        expect(await fflonkVerify(r1csFilename, wtns, { publicInputs: [1] })).to.be.equal(false);
        // The order of the scalar field: the same element of the field as zero
        expect(await fflonkVerify(r1csFilename, wtns, { publicInputs: [curve.r] })).to.be.equal(false);
    });

    it("Fflonk smart contract 1 aliased input, with a proof made for the alias", async () => {
        expect(await fflonkVerify(
            path.join("../test", "fflonk", "circuit.r1cs"),
            path.join("../test", "fflonk", "witness.wtns"),
            { aliasedInput: 0 }
        )).to.be.equal(false);
    });

    it("Fflonk smart contract 3 inputs, 1 aliased, with a proof made for the alias", async () => {
        expect(await fflonkVerify(
            path.join("../test", "circuit2", "circuit.r1cs"),
            path.join("../test", "circuit2", "witness.wtns"),
            { aliasedInput: 2 }
        )).to.be.equal(false);
    });

    // A verifier can not be exported from a zkey that has no contributions
    async function newGroth16ZKey(r1csFilename, zkeyFilename) {
        const zkey0 = { type: "mem" };
        await snarkjs.zKey.newZKey(r1csFilename, ptauFilename, zkey0);
        await snarkjs.zKey.contribute(zkey0, zkeyFilename, "Test", "Entropy");
    }

    async function groth16Verify(r1csFilename, wtnsFilename) {
        const solidityVerifierFilename = path.join("contracts", "groth16.sol");

        const zkeyFilename = { type: "mem" };

        await newGroth16ZKey(r1csFilename, zkeyFilename);
        const { proof: proof, publicSignals: publicInputs } = await snarkjs.groth16.prove(zkeyFilename, wtnsFilename);

        const proofA = [proof.pi_a[0], proof.pi_a[1]];
        // G2 coordinates are swapped to EIP-197 order here; the verifier
        // expects _pB im-first.  exportSolidityCallData does the same swap --
        // see the groth16 exportSolidityCallData test below, which pins that
        // exporter and verifier agree.
        const proofB = [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]]];
        const proofC = [proof.pi_c[0], proof.pi_c[1]];

        // Generate groth16 verifier solidity file from groth16 template + zkey
        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkeyFilename, templates);
        fs.writeFileSync(solidityVerifierFilename, verifierCode, "utf-8");

        // Compile the groth16 verifier smart contract
        await run("compile");

        // Deploy mock groth16 verifier
        const VerifierFactory = await ethers.getContractFactory("Groth16Verifier");
        verifierContract = await VerifierFactory.deploy();

        return await verifierContract.verifyProof(proofA, proofB, proofC, publicInputs);
    }

    // Pins the contract between `zkey export soliditycalldata` and the exported
    // verifier.  Nothing else covers it: every other test builds the calldata by
    // hand, so both could drift from each other and stay green.  The G2 ordering
    // convention -- verification-key constants im-first inside the contract, the
    // proof's B swapped by the caller -- is only correct if these two agree, and
    // that agreement is an ABI: verifiers are deployed immutably, so changing
    // either side desynchronises every deployment that already exists.
    async function groth16VerifyViaExportedCallData(r1csFilename, wtnsFilename) {
        const solidityVerifierFilename = path.join("contracts", "groth16.sol");
        const zkeyFilename = { type: "mem" };

        await newGroth16ZKey(r1csFilename, zkeyFilename);
        const { proof, publicSignals } = await snarkjs.groth16.prove(zkeyFilename, wtnsFilename);

        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkeyFilename, templates);
        fs.writeFileSync(solidityVerifierFilename, verifierCode, "utf-8");
        await run("compile");

        const VerifierFactory = await ethers.getContractFactory("Groth16Verifier");
        verifierContract = await VerifierFactory.deploy();

        // Take the arguments exactly as the CLI would emit them.
        const callData = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
        const [a, b, c, inputs] = JSON.parse(`[${callData}]`);

        return await verifierContract.verifyProof(a, b, c, inputs);
    }

    async function groth16VerifyAliased(r1csFilename, wtnsFilename) {
        const solidityVerifierFilename = path.join("contracts", "groth16.sol");

        const zkeyFilename = { type: "mem" };

        await newGroth16ZKey(r1csFilename, zkeyFilename);
        const { proof: proof, publicSignals: publicInputs } = await snarkjs.groth16.prove(zkeyFilename, wtnsFilename);

        const proofA = [proof.pi_a[0], proof.pi_a[1]];
        const proofB = [[proof.pi_b[0][1], proof.pi_b[0][0]], [proof.pi_b[1][1], proof.pi_b[1][0]],];
        const proofC = [proof.pi_c[0], proof.pi_c[1]];

        // Generate groth16 verifier solidity file from groth16 template + zkey
        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkeyFilename, templates);
        fs.writeFileSync(solidityVerifierFilename, verifierCode, "utf-8");

        // Compile the groth16 verifier smart contract
        await run("compile");

        let pi_with_alias = [...publicInputs];
        pi_with_alias[1] = BigInt(publicInputs[1]) + 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

        // Deploy mock groth16 verifier
        const VerifierFactory = await ethers.getContractFactory("Groth16Verifier");
        verifierContract = await VerifierFactory.deploy();

        return await verifierContract.verifyProof(proofA, proofB, proofC, pi_with_alias);
    }

    // With options.exportedCallData, the arguments are taken exactly as the CLI would emit them.
    // With options.aliased, the first public input is replaced by an alias of it (see verifyAliased).
    // With options.aliasedInput, the proof is built by a prover that is not honest and that
    // public input is its value plus the order of the scalar field. It must not be accepted.
    async function plonkVerify(r1csFilename, wtnsFilename, options = {}) {
        const solidityVerifierFilename = path.join("contracts", "plonk.sol");

        const zkeyFilename = { type: "mem" };

        await snarkjs.plonk.setup(r1csFilename, ptauFilename, zkeyFilename);
        const { proof: proofJson, publicSignals: publicInputs } = (options.aliasedInput === undefined)
            ? await snarkjs.plonk.prove(zkeyFilename, wtnsFilename)
            : await proveWithAliasedPublicSignal("plonk", zkeyFilename, wtnsFilename, options.aliasedInput);

        // Generate plonk verifier solidity file from plonk template + zkey
        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkeyFilename, templates);
        fs.writeFileSync(solidityVerifierFilename, verifierCode, "utf-8");

        // Compile the plonk verifier smart contract
        await run("compile");

        // Deploy mock plonk verifier
        const VerifierFactory = await ethers.getContractFactory("PlonkVerifier");
        verifierContract = await VerifierFactory.deploy();

        // Verify the proof in the smart contract
        const proof =
            [
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.A[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.A[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.B[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.B[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.C[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.C[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Z[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Z[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T1[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T1[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T2[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T2[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T3[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.T3[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Wxi[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Wxi[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Wxiw[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.Wxiw[1]).toHexString(), 32),

                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_a).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_b).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_c).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_s1).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_s2).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(proofJson.eval_zw).toHexString(), 32),
            ];

        if (options.aliased) return await verifyAliased(proof, publicInputs);

        if (options.exportedCallData) {
            const callData = await snarkjs.plonk.exportSolidityCallData(proofJson, publicInputs);
            const [exportedProof, exportedInputs] = parseCallData(callData);

            return await verifierContract.verifyProof(exportedProof, exportedInputs);
        }

        return await verifierContract.verifyProof(proof, publicInputs);
    };

    async function fflonkVerify(r1csFilename, wtnsFilename, options = {}) {
        const solidityVerifierFilename = path.join("contracts", "fflonk.sol");

        const zkeyFilename = { type: "mem" };

        await snarkjs.fflonk.setup(r1csFilename, ptauFilename, zkeyFilename);
        const { proof: proofJson, publicSignals: publicInputs } = (options.aliasedInput === undefined)
            ? await snarkjs.fflonk.prove(zkeyFilename, wtnsFilename)
            : await proveWithAliasedPublicSignal("fflonk", zkeyFilename, wtnsFilename, options.aliasedInput);

        // Generate fflonk verifier solidity file from fflonk template + zkey
        const verifierCode = await snarkjs.zKey.exportSolidityVerifier(zkeyFilename, templates);
        fs.writeFileSync(solidityVerifierFilename, verifierCode, "utf-8");

        // Compile the fflonk verifier smart contract
        await run("compile");

        // Deploy mock fflonk verifier
        const VerifierFactory = await ethers.getContractFactory("FflonkVerifier");
        verifierContract = await VerifierFactory.deploy();

        // Verify the proof in the smart contract
        const { evaluations, polynomials } = proofJson;

        const proof = 
            [
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.C1[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.C1[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.C2[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.C2[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.W1[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.W1[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.W2[0]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(polynomials.W2[1]).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.ql).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.qr).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.qm).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.qo).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.qc).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.s1).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.s2).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.s3).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.a).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.b).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.c).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.z).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.zw).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.t1w).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.t2w).toHexString(), 32),
                ethers.utils.hexZeroPad(ethers.BigNumber.from(evaluations.inv).toHexString(), 32),
            ];

        if (options.aliased) return await verifyAliased(proof, publicInputs);

        if (options.exportedCallData) {
            const callData = await snarkjs.fflonk.exportSolidityCallData(publicInputs, proofJson);
            const [exportedProof, exportedInputs] = parseCallData(callData);

            return await verifierContract.verifyProof(exportedProof, exportedInputs);
        }

        return await verifierContract.verifyProof(proof, options.publicInputs || publicInputs);
    };

    // The arguments of verifyProof from the output of an exporter of calldata. The exporters of plonk
    // and fflonk do not write JSON: plonk has no comma between the two arrays and fflonk does not
    // quote the numbers.
    function parseCallData(callData) {
        const json = callData.replace(/"/g, "").replace(/0x[0-9a-fA-F]+/g, "\"$&\"").replace(/\]\s*\[/g, "],[");

        return JSON.parse(`[${json}]`);
    }

    // Verifies the proof replacing the first public input by an alias of it (the same value modulo r).
    // A proof made by the prover of snarkjs is never valid for the alias, because the challenges are
    // computed from the public inputs. So the call is traced to assert that the alias is rejected by
    // the range check of the public inputs, that is, before any challenge is computed.
    async function verifyAliased(proof, publicInputs) {
        const pi_with_alias = [...publicInputs];
        pi_with_alias[0] = BigInt(publicInputs[0]) + curve.r;

        const call = await verifierContract.populateTransaction.verifyProof(proof, pi_with_alias);
        const trace = await ethers.provider.send("debug_traceCall", [call, "latest", { disableMemory: true, disableStorage: true }]);
        const hashes = trace.structLogs.filter((step) => step.op == "KECCAK256" || step.op == "SHA3");
        expect(hashes.length).to.be.equal(0);

        return await verifierContract.verifyProof(proof, pi_with_alias);
    }
});
