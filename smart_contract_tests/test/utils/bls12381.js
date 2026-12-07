/* global BigInt */
import hardhat from "hardhat";

// True when the Hardhat network has the EIP-2537 precompiles (Prague onwards).
// The only older fork these tests are run on is cancun (see test/utils/pre_prague.cjs).
export const hasEIP2537 = hardhat.network.config.hardfork !== "cancun";

export const G1ADD = "0x000000000000000000000000000000000000000b";
export const G1MSM = "0x000000000000000000000000000000000000000c";
export const PAIRING_CHECK = "0x000000000000000000000000000000000000000f";

// 32-byte word as 64 hex digits (no 0x)
export const word = (v) => BigInt(v).toString(16).padStart(64, "0");

// Base field element in EIP-2537 form: 64 bytes big-endian (no 0x)
export const fp = (v) => BigInt(v).toString(16).padStart(128, "0");

// G1 point in EIP-2537 form (128 bytes); the point at infinity is all zeros
export function g1(curve, P) {
    if (curve.G1.isZero(P)) return "0".repeat(256);
    const o = curve.G1.toObject(curve.G1.toAffine(P));
    return fp(o[0]) + fp(o[1]);
}

// G2 point in EIP-2537 form (256 bytes): x.c0, x.c1, y.c0, y.c1
export function g2(curve, P) {
    if (curve.G2.isZero(P)) return "0".repeat(512);
    const o = curve.G2.toObject(curve.G2.toAffine(P));
    return fp(o[0][0]) + fp(o[0][1]) + fp(o[1][0]) + fp(o[1][1]);
}
