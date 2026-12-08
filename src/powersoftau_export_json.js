/*
    Copyright 2018 0KIMS association.

    This file is part of snarkJS.

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

import * as utils from "./powersoftau_utils.js";
import * as binFileUtils from "@iden3/binfileutils";
import { byteArray2hex, log2 } from "./misc.js";
import { utils as ffUtils } from "ffjavascript";

/*
    Exports a powers of tau file to an object that can be written as JSON.

    A point is exported with its coordinates, [x, y, z], as zkey export json does. The numbers are
    strings in base 10 and the hashes are strings in hexadecimal.

    Only the sections that the file has are exported: a file that was imported without points has no
    points, and a file has the lagrange sections only after prepare phase2.
*/
export default async function exportJson(pTauFilename, verbose) {
    const {fd, sections} = await binFileUtils.readBinFile(pTauFilename, "ptau", 1);

    const {curve, power} = await utils.readPTauHeader(fd, sections);

    const pTau = {};
    pTau.q = curve.q;
    pTau.power = power;
    pTau.contributions = (await utils.readContributions(fd, curve, sections)).map(exportContribution);

    if (sections[2]) pTau.tauG1 = await exportSection(2, "G1", (2 ** power)*2 -1, "tauG1");
    if (sections[3]) pTau.tauG2 = await exportSection(3, "G2", (2 ** power), "tauG2");
    if (sections[4]) pTau.alphaTauG1 = await exportSection(4, "G1", (2 ** power), "alphaTauG1");
    if (sections[5]) pTau.betaTauG1 = await exportSection(5, "G1", (2 ** power), "betaTauG1");
    if (sections[6]) pTau.betaG2 = await exportSection(6, "G2", 1, "betaG2");

    if (sections[12]) pTau.lTauG1 = await exportLagrange(12, "G1", "lTauG1");
    if (sections[13]) pTau.lTauG2 = await exportLagrange(13, "G2", "lTauG2");
    if (sections[14]) pTau.lAlphaTauG1 = await exportLagrange(14, "G1", "lAlphaTauG1");
    if (sections[15]) pTau.lBetaTauG1 = await exportLagrange(15, "G1", "lBetaTauG1");

    await fd.close();

    return ffUtils.stringifyBigInts(pTau);


    function exportContribution(c) {
        const res = {};
        res.tauG1 = curve.G1.toObject(c.tauG1);
        res.tauG2 = curve.G2.toObject(c.tauG2);
        res.alphaG1 = curve.G1.toObject(c.alphaG1);
        res.betaG1 = curve.G1.toObject(c.betaG1);
        res.betaG2 = curve.G2.toObject(c.betaG2);

        res.key = {};
        for (const k of ["tau", "alpha", "beta"]) {
            res.key[k] = {
                g1_s: curve.G1.toObject(c.key[k].g1_s),
                g1_sx: curve.G1.toObject(c.key[k].g1_sx),
                g2_spx: curve.G2.toObject(c.key[k].g2_spx),
            };
        }

        res.partialHash = byteArray2hex(c.partialHash);
        res.nextChallenge = byteArray2hex(c.nextChallenge);
        res.responseHash = byteArray2hex(c.responseHash);
        res.type = c.type;
        if (typeof c.name != "undefined") res.name = c.name;
        if (typeof c.numIterationsExp != "undefined") res.numIterationsExp = c.numIterationsExp;
        if (typeof c.beaconHash != "undefined") res.beaconHash = byteArray2hex(c.beaconHash);

        return res;
    }

    async function exportSection(sectionId, groupName, nPoints, sectionName) {
        const G = curve[groupName];
        const sG = G.F.n8*2;

        const res = [];
        await binFileUtils.startReadUniqueSection(fd, sections, sectionId);
        for (let i=0; i< nPoints; i++) {
            if ((verbose)&&i&&(i%10000 == 0)) console.log(`${sectionName}: ` + i);
            const buff = await fd.read(sG);
            res.push(G.toObject(G.fromRprLEM(buff, 0)));
        }
        await binFileUtils.endReadSection(fd);

        return res;
    }

    async function exportLagrange(sectionId, groupName, sectionName) {
        const G = curve[groupName];
        const sG = G.F.n8*2;

        // The section has the points of the powers 0, 1, ..., lastPower: 2^(lastPower+1) - 1 points.
        // lastPower is the power of the file, or one more in the section of tauG1 (see prepare phase2)
        const nPointsSection = sections[sectionId][0].size / sG;
        const lastPower = log2(nPointsSection + 1) - 1;
        if ((2 ** (lastPower + 1)) - 1 != nPointsSection) {
            throw new Error(`${sectionName}: Invalid size of the section`);
        }

        const res = [];
        await binFileUtils.startReadUniqueSection(fd, sections, sectionId);
        for (let p=0; p<=lastPower; p++) {
            if (verbose) console.log(`${sectionName}: Power: ${p}`);
            res[p] = [];
            const nPoints = (2 ** p);
            for (let i=0; i<nPoints; i++) {
                if ((verbose)&&i&&(i%10000 == 0)) console.log(`${sectionName}: ${i}/${nPoints}`);
                const buff = await fd.read(sG);
                res[p].push(G.toObject(G.fromRprLEM(buff, 0)));
            }
        }
        await binFileUtils.endReadSection(fd);
        return res;
    }

}
