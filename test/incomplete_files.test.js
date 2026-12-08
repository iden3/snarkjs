import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";

import * as binFileUtils from "@iden3/binfileutils";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";
import { assertCompleteBinFile } from "../src/misc.js";

// A file that is smaller than its sections, for example because its download was cut. A command that
// reads out of a file of the file system never ends, so these tests have their own timeout.
describe("Files that are not complete", function () {
    this.timeout(120000);

    const ptau = path.join("test", "bls12381", "powersOfTau10_final.ptau");
    const r1cs = path.join("test", "bls12381", "circuit_1pub.r1cs");

    let curve;
    let dir;
    let sections;
    let data;

    // A copy of the powers of tau with the given size
    function truncated(name, size) {
        const fileName = path.join(dir, name);
        fs.writeFileSync(fileName, data.subarray(0, size));
        return fileName;
    }

    before(async () => {
        curve = await getCurveFromName("bls12381");
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "snarkjs-test-"));
        data = fs.readFileSync(ptau);

        const bin = await binFileUtils.readBinFile(ptau, "ptau", 1);
        sections = bin.sections;
        await bin.fd.close();
    });

    after(async () => {
        await curve.terminate();
        fs.rmSync(dir, {recursive: true, force: true});
    });

    describe("assertCompleteBinFile", () => {
        it("accepts a complete file", async () => {
            await assertCompleteBinFile(ptau);
            await assertCompleteBinFile({type: "mem", data: new Uint8Array(data)});
        });

        it("rejects a file that ends in the middle of a section", async () => {
            const size = sections[13][0].p + Math.floor(sections[13][0].size / 2);

            await assert.rejects(assertCompleteBinFile(truncated("middle.ptau", size)), /middle\.ptau: The file is not complete/);
            await assert.rejects(assertCompleteBinFile({type: "mem", data: new Uint8Array(data.subarray(0, size))}), /The file is not complete/);
        });

        it("rejects a file without its last byte", async () => {
            await assert.rejects(assertCompleteBinFile(truncated("lastbyte.ptau", data.length - 1)), /The file is not complete/);
        });

        it("rejects a file that ends in the header of a section", async () => {
            // The header of a section is the 12 bytes before its content
            await assert.rejects(assertCompleteBinFile(truncated("header.ptau", sections[3][0].p - 5)), /The file is not complete/);
            await assert.rejects(assertCompleteBinFile(truncated("start.ptau", 10)), /The file is not complete/);
        });
    });

    const setups = {
        "groth16 setup": (ptauName) => snarkjs.zKey.newZKey(r1cs, ptauName, {type: "mem"}),
        "plonk setup": (ptauName) => snarkjs.plonk.setup(r1cs, ptauName, {type: "mem"}),
        "fflonk setup": (ptauName) => snarkjs.fflonk.setup(r1cs, ptauName, {type: "mem"}),
    };

    for (const [name, setup] of Object.entries(setups)) {
        it(`${name} rejects powers of tau that are not complete`, async () => {
            // The file ends in the lagrange sections, that the setup of a small circuit does not read whole
            const sizes = {
                "section13": sections[13][0].p + Math.floor(sections[13][0].size / 2),
                "lastsection": data.length - 1,
            };
            for (const [where, size] of Object.entries(sizes)) {
                const fileName = truncated(`${name.replace(" ", "_")}_${where}.ptau`, size);

                await assert.rejects(setup(fileName), /The file is not complete/, where);
            }
        });
    }
});
