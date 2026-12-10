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

/*
Header(1)
    n8
    prime
    power
tauG1(2)
    {(2 ** power)*2-1} [
        G1, tau*G1, tau^2 * G1, ....
    ]
tauG2(3)
    {2 ** power}[
        G2, tau*G2, tau^2 * G2, ...
    ]
alphaTauG1(4)
    {2 ** power}[
        alpha*G1, alpha*tau*G1, alpha*tau^2*G1,....
    ]
betaTauG1(5)
    {2 ** power} []
        beta*G1, beta*tau*G1, beta*tau^2*G1, ....
    ]
betaG2(6)
    {1}[
        beta*G2
    ]
contributions(7)
    NContributions
    {NContributions}[
        tau*G1
        tau*G2
        alpha*G1
        beta*G1
        beta*G2
        pubKey
            tau_g1s
            tau_g1sx
            tau_g2spx
            alpha_g1s
            alpha_g1sx
            alpha_g1spx
            beta_g1s
            beta_g1sx
            beta_g1spx
        partialHash (216 bytes) See https://github.com/mafintosh/blake2b-wasm/blob/23bee06945806309977af802bc374727542617c7/blake2b.wat#L9
        hashNewChallenge
    ]
 */

import * as ptauUtils from "./powersoftau_utils.js";
import * as binFileUtils from "@iden3/binfileutils";
import { blake2b } from "@noble/hashes/blake2b";
import * as misc from "./misc.js";

// The file is written with big pages: its sections are written in blocks of many points
const FILE_CACHE_SIZE = 1 << 25;
const FILE_PAGE_SIZE = 1 << 20;

export default async function newAccumulator(curve, power, fileName, logger) {

    const fd = await binFileUtils.createBinFile(fileName, "ptau", 1, 7, FILE_CACHE_SIZE, FILE_PAGE_SIZE);

    await ptauUtils.writePTauHeader(fd, curve, power, 0);

    const nPoints = 2 ** power;

    await writeSection(2, "tauG1", "G1", nPoints*2 - 1);
    await writeSection(3, "tauG2", "G2", nPoints);
    await writeSection(4, "alphaTauG1", "G1", nPoints);
    await writeSection(5, "betaTauG1", "G1", nPoints);
    await writeSection(6, "betaG2", "G2", 1);

    // Contributions
    ///////////
    await binFileUtils.startWriteSection(fd, 7);
    await fd.writeULE32(0); // 0 Contributions
    await binFileUtils.endWriteSection(fd);

    await fd.close();

    const firstChallengeHash = ptauUtils.calculateFirstChallengeHash(curve, power, logger);

    if (logger) logger.debug(misc.formatHash(blake2b.create({ dkLen: 64 }).digest(), "Blank Contribution Hash:"));

    if (logger) logger.info(misc.formatHash(firstChallengeHash, "First Contribution Hash:"));

    return firstChallengeHash;

    // Writes a section with n times the generator of the group
    async function writeSection(idSection, sectionName, groupName, n) {
        const buffPoint = curve[groupName].oneAffine;
        const blockSize = Math.min(n, ptauUtils.POINTS_PER_BLOCK);
        const buffBlock = misc.repeatBuffer(buffPoint, blockSize);

        await binFileUtils.startWriteSection(fd, idSection);
        for (let i=0; i<n; i+=blockSize) {
            const nBlock = Math.min(blockSize, n-i);
            await fd.write(nBlock == blockSize ? buffBlock : buffBlock.subarray(0, nBlock*buffPoint.byteLength));
            if ((logger)&&((i%ptauUtils.POINTS_PER_LOG) == 0)&&i) logger.log(`${sectionName}: ${i}/${n}`);
        }
        await binFileUtils.endWriteSection(fd);
    }

}
