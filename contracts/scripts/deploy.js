import hre from 'hardhat';
import fs from 'node:fs';
import path from 'node:path';

const { ethers } = hre;

async function main() {
  const generatedVerifierV1 = path.resolve('contracts/Groth16Verifier.sol');
  const generatedVerifierV2 = path.resolve('contracts/Groth16VerifierV2.sol');
  if (!fs.existsSync(generatedVerifierV1) || !fs.existsSync(generatedVerifierV2)) {
    throw new Error('Groth16Verifier.sol / Groth16VerifierV2.sol not found. Run `npm run zk:build` from the repository root first.');
  }

  const VerifierV1 = await ethers.getContractFactory('Groth16Verifier');
  const verifierV1 = await VerifierV1.deploy();
  await verifierV1.waitForDeployment();

  const VerifierV2 = await ethers.getContractFactory('Groth16VerifierV2');
  const verifierV2 = await VerifierV2.deploy();
  await verifierV2.waitForDeployment();

  const Registry = await ethers.getContractFactory('MatchRegistry');
  const registry = await Registry.deploy(await verifierV1.getAddress(), await verifierV2.getAddress());
  await registry.waitForDeployment();

  console.log('GROTH16_VERIFIER_V1_ADDRESS=' + (await verifierV1.getAddress()));
  console.log('GROTH16_VERIFIER_V2_ADDRESS=' + (await verifierV2.getAddress()));
  console.log('MATCH_REGISTRY_ADDRESS=' + (await registry.getAddress()));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
