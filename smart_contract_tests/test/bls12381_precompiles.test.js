import { expect } from "chai";
import fs from "fs";
import path from "path";
import hardhat from "hardhat";
const { ethers, run } = hardhat;

import * as snarkjs from "snarkjs";

import { hasEIP2537, G1ADD, G1MSM, PAIRING_CHECK, word, fp, g1, g2 } from "./utils/bls12381.js";

const PROBE_SOURCE = `// SPDX-License-Identifier: GPL-3.0
pragma solidity >=0.7.0 <0.9.0;

contract PrecompileProbe {
    function probe(address target, bytes calldata input) external view returns (bool success, bytes memory out) {
        (success, out) = target.staticcall(input);
    }
}
`;

// Checks that the EVM used by the tests implements the EIP-2537 precompiles the
// BLS12-381 verifiers rely on, with the encodings and failure modes the templates assume.
describe("EIP-2537 precompiles", function () {
    this.timeout(1000000000);

    let curve;
    let probe;

    before(async () => {
        curve = await snarkjs.curves.getCurveFromName("bls12381");

        await fs.promises.mkdir("contracts", { recursive: true });
        fs.writeFileSync(path.join("contracts", "precompile_probe.sol"), PROBE_SOURCE, "utf-8");
        await run("compile");

        const factory = await ethers.getContractFactory("PrecompileProbe");
        probe = await factory.deploy();
    });

    after(async () => {
        await curve.terminate();
    });

    async function call(to, data) {
        const res = await probe.probe(to, "0x" + data);
        return { success: res.success, out: res.out };
    }

    if (!hasEIP2537) {
        it("without EIP-2537 a call to the precompile address succeeds and returns nothing", async () => {
            // This is why the verifiers must check the size of the returned data
            const G = curve.G1.g;
            for (const [to, data] of [
                [G1ADD, g1(curve, G) + g1(curve, G)],
                [G1MSM, g1(curve, G) + word(5)],
                [PAIRING_CHECK, g1(curve, G) + g2(curve, curve.G2.g)],
            ]) {
                const res = await call(to, data);
                expect(res.success).to.be.equal(true);
                expect(res.out).to.be.equal("0x");
            }
        });
        return;
    }

    it("G1ADD adds two points", async () => {
        const G = curve.G1.g;
        const res = await call(G1ADD, g1(curve, G) + g1(curve, G));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + g1(curve, curve.G1.double(G)));
    });

    it("G1ADD treats the all-zero encoding as the point at infinity", async () => {
        const G = curve.G1.g;
        const res = await call(G1ADD, g1(curve, G) + g1(curve, curve.G1.zero));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + g1(curve, G));
    });

    it("G1MSM computes a multi scalar multiplication", async () => {
        const G = curve.G1.g;
        const P = curve.G1.timesScalar(G, 7n);
        const expected = curve.G1.add(curve.G1.timesScalar(G, 5n), curve.G1.timesScalar(P, 11n));
        const res = await call(G1MSM, g1(curve, G) + word(5) + g1(curve, P) + word(11));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + g1(curve, expected));
    });

    it("G1MSM accepts the point at infinity and a zero scalar", async () => {
        const G = curve.G1.g;
        const res = await call(G1MSM, g1(curve, curve.G1.zero) + word(9) + g1(curve, G) + word(0));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + g1(curve, curve.G1.zero));
    });

    it("G1MSM accepts scalars that are not reduced", async () => {
        const G = curve.G1.g;
        const res = await call(G1MSM, g1(curve, G) + word(curve.r + 3n));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + g1(curve, curve.G1.timesScalar(G, 3n)));
    });

    it("G1MSM fails on empty input", async () => {
        const res = await call(G1MSM, "");
        expect(res.success).to.be.equal(false);
    });

    it("G1MSM rejects a point outside the subgroup that G1ADD accepts", async () => {
        // (0, 2) is on the curve y^2 = x^3 + 4 and has order 3
        const P = fp(0) + fp(2);
        const add = await call(G1ADD, P + g1(curve, curve.G1.zero));
        expect(add.success).to.be.equal(true);
        expect(add.out).to.be.equal("0x" + P);

        const msm = await call(G1MSM, P + word(1));
        expect(msm.success).to.be.equal(false);

        // also when its scalar is zero
        const msm0 = await call(G1MSM, P + word(0));
        expect(msm0.success).to.be.equal(false);
    });

    it("G1MSM rejects a point that is not on the curve", async () => {
        const res = await call(G1MSM, fp(1) + fp(1) + word(1));
        expect(res.success).to.be.equal(false);
    });

    it("G1MSM rejects a coordinate with non-zero padding or not reduced", async () => {
        const good = g1(curve, curve.G1.g);
        const padded = await call(G1MSM, "01" + good.slice(2) + word(1));
        expect(padded.success).to.be.equal(false);

        // x + p is the same field element, but is not a canonical encoding
        const o = curve.G1.toObject(curve.G1.g);
        const notReduced = await call(G1MSM, fp(o[0] + curve.q) + fp(o[1]) + word(1));
        expect(notReduced.success).to.be.equal(false);
    });

    it("PAIRING_CHECK takes Fp2 elements as c0 then c1", async () => {
        const G1 = curve.G1.g;
        const G2 = curve.G2.g;

        const ok = await call(PAIRING_CHECK, g1(curve, G1) + g2(curve, G2) + g1(curve, curve.G1.neg(G1)) + g2(curve, G2));
        expect(ok.success).to.be.equal(true);
        expect(ok.out).to.be.equal("0x" + word(1));

        const ok2 = await call(PAIRING_CHECK, g1(curve, G1) + g2(curve, G2) + g1(curve, G1) + g2(curve, curve.G2.neg(G2)));
        expect(ok2.success).to.be.equal(true);
        expect(ok2.out).to.be.equal("0x" + word(1));

        const ko = await call(PAIRING_CHECK, g1(curve, G1) + g2(curve, G2) + g1(curve, G1) + g2(curve, G2));
        expect(ko.success).to.be.equal(true);
        expect(ko.out).to.be.equal("0x" + word(0));
    });

    it("PAIRING_CHECK accepts the point at infinity and fails on empty input", async () => {
        const res = await call(PAIRING_CHECK, g1(curve, curve.G1.zero) + g2(curve, curve.G2.g));
        expect(res.success).to.be.equal(true);
        expect(res.out).to.be.equal("0x" + word(1));

        const empty = await call(PAIRING_CHECK, "");
        expect(empty.success).to.be.equal(false);
    });

    it("PAIRING_CHECK rejects a G1 point outside the subgroup", async () => {
        const res = await call(PAIRING_CHECK, fp(0) + fp(2) + g2(curve, curve.G2.g));
        expect(res.success).to.be.equal(false);
    });
});
