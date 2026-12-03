import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const circuitsDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(circuitsDir, '..');
const buildDir = path.join(circuitsDir, 'build');
const patientZkDir = path.join(rootDir, 'apps', 'patient', 'public', 'zk');
const contractsDir = path.join(rootDir, 'contracts', 'contracts');

mkdirSync(buildDir, { recursive: true });
mkdirSync(patientZkDir, { recursive: true });

function resolvePackageBin(packageName, binName = packageName) {
  const candidates = [
    path.join(rootDir, 'node_modules', packageName, 'package.json'),
    path.join(circuitsDir, 'node_modules', packageName, 'package.json'),
  ];

  const packageJsonPath = candidates.find(existsSync);
  if (!packageJsonPath) {
    throw new Error(`Cannot find ${packageName}. Run "npm install" from the AAROGYAN project root first.`);
  }

  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const bin = packageJson.bin;
  const relativeBin =
    typeof bin === 'string' ? bin : bin && typeof bin === 'object' ? bin[binName] ?? Object.values(bin)[0] : null;

  if (!relativeBin) {
    throw new Error(`Package ${packageName} does not expose a CLI binary.`);
  }

  return path.resolve(path.dirname(packageJsonPath), relativeBin);
}

const circomCli = resolvePackageBin('circom2', 'circom2');
const snarkjsCli = resolvePackageBin('snarkjs', 'snarkjs');

function runNodeCli(cliPath, args, cwd) {
  console.log(`\n> node "${cliPath}" ${args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ')}`);
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    stdio: 'inherit',
    shell: false,
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log('AAROGYAN — Windows-safe ZK build (v1 legacy + v2 flexible rules)');
console.log(`Platform: ${process.platform}`);
console.log(`Node: ${process.version}`);

if (!existsSync(path.join(buildDir, 'pot14_final.ptau'))) {
  console.log('\n[PTA] Creating development Powers of Tau (pot14)...');
  runNodeCli(snarkjsCli, ['powersoftau', 'new', 'bn128', '14', 'pot14_0000.ptau', '-v'], buildDir);
  runNodeCli(
    snarkjsCli,
    [
      'powersoftau',
      'contribute',
      'pot14_0000.ptau',
      'pot14_0001.ptau',
      '--name=AAROGYAN dev contribution',
      '-e=aarogyan-academic-dev-entropy',
    ],
    buildDir
  );
  runNodeCli(
    snarkjsCli,
    ['powersoftau', 'prepare', 'phase2', 'pot14_0001.ptau', 'pot14_final.ptau', '-v'],
    buildDir
  );
} else {
  console.log('\n[PTA] Reusing existing pot14_final.ptau.');
}

function buildCircuit({ sourceFile, baseName, contractName, verifierFile, wasmDest, zkeyDest }) {
  console.log(`\n=== Building ${sourceFile} (${baseName}) ===`);
  for (const suffix of ['.r1cs', '.sym', '_0000.zkey', '_final.zkey', '_verification_key.json', '_js']) {
    rmSync(path.join(buildDir, `${baseName}${suffix}`), { recursive: true, force: true });
  }
  runNodeCli(
    circomCli,
    [sourceFile, '--r1cs', '--wasm', '--sym', '-l', '../node_modules', '-o', 'build'],
    circuitsDir
  );

  const r1cs = `${baseName}.r1cs`;
  const zkey0 = `${baseName}_0000.zkey`;
  const zkeyFinal = `${baseName}_final.zkey`;
  const vkey = `${baseName}_verification_key.json`;
  const verifierPath = path.join(contractsDir, verifierFile);

  runNodeCli(snarkjsCli, ['groth16', 'setup', r1cs, 'pot14_final.ptau', zkey0], buildDir);
  if (!existsSync(path.join(buildDir, zkey0))) {
    throw new Error(`Groth16 setup failed to produce ${zkey0}`);
  }
  runNodeCli(
    snarkjsCli,
    [
      'zkey',
      'contribute',
      zkey0,
      zkeyFinal,
      `--name=Aarogyan ${baseName}`,
      `-e=aarogyan-${baseName}-dev-entropy`,
    ],
    buildDir
  );
  runNodeCli(snarkjsCli, ['zkey', 'export', 'verificationkey', zkeyFinal, vkey], buildDir);
  runNodeCli(snarkjsCli, ['zkey', 'export', 'solidityverifier', zkeyFinal, verifierPath], buildDir);

  if (contractName !== 'Groth16Verifier') {
    const sol = readFileSync(verifierPath, 'utf8').replace(
      'contract Groth16Verifier',
      `contract ${contractName}`
    );
    writeFileSync(verifierPath, sol);
  }

  const wasmSource = path.join(buildDir, `${baseName}_js`, `${baseName}.wasm`);
  const zkeySource = path.join(buildDir, zkeyFinal);
  if (!existsSync(wasmSource)) throw new Error(`Expected WASM missing: ${wasmSource}`);
  if (!existsSync(zkeySource)) throw new Error(`Expected zkey missing: ${zkeySource}`);

  copyFileSync(wasmSource, path.join(patientZkDir, wasmDest));
  copyFileSync(zkeySource, path.join(patientZkDir, zkeyDest));
}

buildCircuit({
  sourceFile: 'eligibility.circom',
  baseName: 'eligibility',
  contractName: 'Groth16Verifier',
  verifierFile: 'Groth16Verifier.sol',
  wasmDest: 'eligibility.wasm',
  zkeyDest: 'eligibility_final.zkey',
});

buildCircuit({
  sourceFile: 'eligibility_v2.circom',
  baseName: 'eligibility_v2',
  contractName: 'Groth16VerifierV2',
  verifierFile: 'Groth16VerifierV2.sol',
  wasmDest: 'eligibility_v2.wasm',
  zkeyDest: 'eligibility_v2_final.zkey',
});

console.log('\n[8/8] ZK build complete (v1 + v2).');
console.log(`V1 WASM/ZKEY: ${path.join(patientZkDir, 'eligibility.wasm')}`);
console.log(`V2 WASM/ZKEY: ${path.join(patientZkDir, 'eligibility_v2.wasm')}`);
console.log(`Verifiers: ${contractsDir}`);
