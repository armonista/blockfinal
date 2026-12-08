import { expect } from 'chai';
import hre from 'hardhat';

const { ethers } = hre;

describe('MatchRegistry & Aarogyan Contracts', function () {
  async function deployRegistryFixture() {
    const VerifierV1 = await ethers.getContractFactory('Groth16Verifier');
    const verifierV1 = await VerifierV1.deploy();
    await verifierV1.waitForDeployment();

    const VerifierV2 = await ethers.getContractFactory('Groth16VerifierV2');
    const verifierV2 = await VerifierV2.deploy();
    await verifierV2.waitForDeployment();

    const Registry = await ethers.getContractFactory('MatchRegistry');
    const registry = await Registry.deploy(await verifierV1.getAddress(), await verifierV2.getAddress());
    await registry.waitForDeployment();

    const [owner, ephemeral] = await ethers.getSigners();
    return { registry, verifierV1, verifierV2, owner, ephemeral };
  }

  it('deploys Groth16Verifier, Groth16VerifierV2, and MatchRegistry cleanly', async function () {
    const { registry, verifierV1, verifierV2 } = await deployRegistryFixture();
    expect(await registry.verifier()).to.equal(await verifierV1.getAddress());
    expect(await registry.verifierV2()).to.equal(await verifierV2.getAddress());
  });

  it('rejects MatchRegistry v2 submission with mismatched trial, revision, criteriaHash, rulesCommitment, or invalid proof', async function () {
    const { registry, ephemeral } = await deployRegistryFixture();
    const a = [1n, 2n];
    const b = [
      [1n, 2n],
      [3n, 4n],
    ];
    const c = [1n, 2n];
    const signals = [12345n, 1002n, 1n, 999n, 888n];

    await expect(
      registry.submitMatchV2(1002n, 1n, 999n, 888n, a, b, c, signals, ethers.ZeroAddress)
    ).to.be.revertedWith('patient=0');

    await expect(
      registry.submitMatchV2(9999n, 1n, 999n, 888n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('trial mismatch');

    await expect(
      registry.submitMatchV2(1002n, 2n, 999n, 888n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('revision mismatch');

    await expect(
      registry.submitMatchV2(1002n, 1n, 111n, 888n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('criteria hash mismatch');

    await expect(
      registry.submitMatchV2(1002n, 1n, 999n, 222n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('rules commitment mismatch');

    await expect(
      registry.submitMatchV2(1002n, 1n, 999n, 888n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('invalid proof');
  });

  it('rejects MatchRegistry v1 submission with invalid proof or trial mismatch', async function () {
    const { registry, ephemeral } = await deployRegistryFixture();
    const a = [1n, 2n];
    const b = [
      [1n, 2n],
      [3n, 4n],
    ];
    const c = [1n, 2n];
    const signals = [123n, 18n, 65n, 70n, 140n, 101n, 1001n];

    await expect(
      registry.submitMatch(9999n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('trial mismatch');

    await expect(
      registry.submitMatch(1001n, a, b, c, signals, ephemeral.address)
    ).to.be.revertedWith('invalid proof');
  });

  it('supports legacy Aarogyan contract replay protection with UltraVerifier', async function () {
    const Verifier = await ethers.getContractFactory('UltraVerifier');
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();

    const Aarogyan = await ethers.getContractFactory('Aarogyan');
    const aarogyan = await Aarogyan.deploy(await verifier.getAddress());
    await aarogyan.waitForDeployment();

    const nullifier = ethers.keccak256(ethers.toUtf8Bytes('e2e-nullifier'));
    const proof = '0x' + 'aa'.repeat(256);
    const publicInputs = [
      ethers.zeroPadValue('0x65', 32),
      nullifier,
      ethers.zeroPadValue('0x12', 32),
      ethers.zeroPadValue('0x41', 32),
    ];

    await expect(aarogyan.submitProof(nullifier, proof, publicInputs, 101n)).to.emit(
      aarogyan,
      'MatchRegistered'
    );
    expect(await aarogyan.usedNullifiers(nullifier)).to.equal(true);
    await expect(aarogyan.submitProof(nullifier, proof, publicInputs, 101n)).to.be.revertedWith(
      'Nullifier already used'
    );
  });
});
