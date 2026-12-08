import assert from "assert";
import path from "path";

import * as binFileUtils from "@iden3/binfileutils";

import * as snarkjs from "../main.js";
import * as zkeyUtils from "../src/zkey_utils.js";
import { getCurveFromName } from "../src/curves.js";

describe("r1cs info", function () {
    this.timeout(1000000000);

    const ptau = path.join("test", "plonk_circuit", "powersOfTau15_final.ptau");
    let curve;

    before(async () => {
        curve = await getCurveFromName("bn128");
    });

    after(async () => {
        await curve.terminate();
    });

    it("returns the header of the circuit, without its constraints", async () => {
        const cir = await snarkjs.r1cs.info(path.join("test", "circuit2", "circuit.r1cs"));

        assert.equal(cir.nVars, 1004);
        assert.equal(cir.nConstraints, 1000);
        assert.equal(cir.nPubInputs, 3);
        assert.equal(cir.nOutputs, 1);
        assert.equal(cir.nPrvInputs, 0);
        assert.equal(typeof cir.constraints, "undefined");
        assert.equal(typeof cir.nPlonkConstraints, "undefined");
    });

    it("prints the same lines as always, and the plonk constraints only when they are asked for", async () => {
        const lines = [];
        const logger = { info: (msg) => lines.push(msg), debug: () => {}, warn: () => {}, error: () => {} };
        const r1cs = path.join("test", "circuit2", "circuit.r1cs");

        await snarkjs.r1cs.info(r1cs, logger);
        assert.deepEqual(lines, [
            "Curve: bn-128",
            "# of Wires: 1004",
            "# of Constraints: 1000",
            "# of Private Inputs: 0",
            "# of Public Inputs: 3",
            "# of Labels: 1005",
            "# of Outputs: 1",
        ]);

        lines.length = 0;
        await snarkjs.r1cs.info(r1cs, logger, { checkAdditions: true });
        assert.deepEqual(lines.slice(7), [
            "# of Plonk Constraints: 2005",
            "# of Plonk Additions: 1001",
        ]);
    });

    for (const circuit of ["groth16", "circuit2", "plonk_circuit", "fflonk"]) {
        it(`counts the constraints and the additions that the setups write in the zkey (${circuit})`, async () => {
            const r1cs = path.join("test", circuit, "circuit.r1cs");
            const cir = await snarkjs.r1cs.info(r1cs, undefined, { checkAdditions: true });

            for (const protocol of ["plonk", "fflonk"]) {
                const zkey = { type: "mem" };
                await snarkjs[protocol].setup(r1cs, ptau, zkey);

                const { fd, sections } = await binFileUtils.readBinFile(zkey, "zkey", 2);
                const header = await zkeyUtils.readHeader(fd, sections);
                await fd.close();

                assert.equal(cir.nPlonkConstraints, header.nConstraints, protocol);
                assert.equal(cir.nPlonkAdditions, header.nAdditions, protocol);
            }
        });
    }
});
