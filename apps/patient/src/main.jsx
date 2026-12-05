import Inbox, { PatientAuth } from './Inbox.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Wallet, keccak256, toUtf8Bytes, verifyMessage } from 'ethers';
import { groth16 } from 'snarkjs';
import { Html5Qrcode } from 'html5-qrcode';
import {
  canonicalJson,
  evaluateCriteriaLocally,
  extractCredentialSlots,
  formatRuleSummary,
  sha256Hex,
} from '../../shared/criteria.js';
import { encryptJson, decryptJson } from './crypto.js';
import {
  IconCheckCircle,
  IconEncrypted,
  IconFingerprint,
  IconInfo,
  IconKey,
  IconLock,
  IconLockOpen,
  IconLogout,
  IconMemory,
  IconPin,
  IconQrScanner,
  IconRefresh,
  IconScience,
  IconShieldLock,
  IconWallet,
} from '../../shared/Icons.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';
const ZK_ENABLED = String(import.meta.env.VITE_ZK_ENABLED || 'false') === 'true';
const LEGACY_STORE = 'aarogyan.encryptedCredential';

function canonical(s) {
  if (Number(s?.credentialSchemaVersion) === 2) {
    return JSON.stringify({
      credentialId: String(s.credentialId),
      credentialSchemaVersion: 2,
      patientReference: String(s.patientReference || ''),
      patientName: String(s.patientName || ''),
      age: Number(s.age),
      fastingGlucoseMgDl: Number(s.fastingGlucoseMgDl ?? s.biomarker),
      biomarker: Number(s.biomarker ?? s.fastingGlucoseMgDl),
      diagnosisCode: Number(s.diagnosisCode),
      salt: String(s.salt),
      sex: String(s.sex || ''),
      region: String(s.region || ''),
      citizenship: String(s.citizenship || ''),
      hba1c: s.hba1c == null ? null : Number(s.hba1c),
      bmi: s.bmi == null ? null : Number(s.bmi),
      pregnantStatus: String(s.pregnantStatus || 'unknown'),
      cancerStatus: String(s.cancerStatus || 'unknown'),
      pregnant: Boolean(s.pregnant),
      cancer: Boolean(s.cancer),
      labDate: s.labDate ? String(s.labDate) : null,
      presentMask: Number(s.presentMask ?? 0),
    });
  }

  const data = {
    credentialId: String(s.credentialId),
    patientReference: String(s.patientReference || ''),
    patientName: String(s.patientName || ''),
    age: Number(s.age),
    biomarker: Number(s.biomarker),
    diagnosisCode: Number(s.diagnosisCode),
    salt: String(s.salt),
  };
  if (Object.hasOwn(s, 'sex')) {
    Object.assign(data, {
      sex: String(s.sex || ''),
      region: String(s.region || ''),
      citizenship: String(s.citizenship || ''),
      hba1c: s.hba1c == null ? null : Number(s.hba1c),
      bmi: s.bmi == null ? null : Number(s.bmi),
      pregnant: Boolean(s.pregnant),
      cancer: Boolean(s.cancer),
    });
  }
  return JSON.stringify(data);
}

function legacyEligible(s, t) {
  const glucose = Number(s.fastingGlucoseMgDl ?? s.biomarker);
  return (
    s.age >= t.minAge &&
    s.age <= t.maxAge &&
    glucose >= t.minBiomarker &&
    glucose <= t.maxBiomarker &&
    s.diagnosisCode === t.requiredDiagnosis
  );
}

function decodeTransfer(text) {
  const raw = text.trim();
  if (raw.startsWith('{')) return JSON.parse(raw);
  if (!raw.startsWith('aarogyan-vc:')) throw new Error('Not a Aarogyan credential code.');
  let b64 = raw.slice('aarogyan-vc:'.length).replaceAll('-', '+').replaceAll('_', '/');
  while (b64.length % 4) b64 += '=';
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function resolveTransfer(text, sessionToken) {
  const raw = text.trim();
  if (raw.startsWith('aarogyan-claim:')) {
    const token = raw.slice('aarogyan-claim:'.length);
    if (!token) throw new Error('Invalid QR handoff token.');
    if (!sessionToken) throw new Error('Sign in to your Patient Wallet before claiming a patient-bound QR code.');
    const r = await fetch(`${API}/api/hospital/handoffs/${encodeURIComponent(token)}/claim`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    const vc = await r.json();
    if (!r.ok) throw new Error(vc.error || 'Could not claim hospital credential.');
    return vc;
  }
  return decodeTransfer(raw);
}

function outcomeBadgeClass(outcome) {
  if (outcome === 'PASS') return 'status-pill--lime';
  if (outcome === 'REVIEW_REQUIRED' || outcome === 'MISSING_DATA') return 'status-pill--warning';
  return 'status-pill--error';
}

function App() {
  const [session, setSession] = useState(null);
  const [invitations, setInvitations] = useState([]);
  const STORE = session ? `aarogyan.encryptedCredential.${session.user.userId}` : LEGACY_STORE;
  const [trials, setTrials] = useState([]);
  const [trialId, setTrialId] = useState('');
  const [credential, setCredential] = useState(null);
  const [registryInfo, setRegistryInfo] = useState(null);
  const [lastClaimedInfo, setLastClaimedInfo] = useState(null);
  const [pin, setPin] = useState('');
  const [status, setStatus] = useState('');
  const [statusTone, setStatusTone] = useState('info');
  const [proofBundle, setProofBundle] = useState(null);
  const [proofStage, setProofStage] = useState('idle');
  const [lastSubmission, setLastSubmission] = useState(null);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [hasSavedVault, setHasSavedVault] = useState(() => Boolean(localStorage.getItem(LEGACY_STORE)));
  const [activeTab, setActiveTab] = useState('inbox');
  const scannerRef = useRef(null);

  function notify(msg, tone = 'info') {
    setStatus(msg);
    setStatusTone(tone);
  }

  useEffect(() => {
    if (!session) return;
    fetch(`${API}/api/trials`)
      .then((r) => r.json())
      .then((x) => {
        setTrials(x);
        const v2 = x.find((t) => t.schemaVersion === 2 && t.activeRevision?.status === 'PUBLISHED');
        const first = v2 || x[0];
        if (first) setTrialId(String(first.id));
      })
      .catch((e) => notify(e.message, 'error'));
  }, [session]);

  useEffect(() => {
    return () => {
      void stopScan();
    };
  }, []);

  function handleAuthenticated(nextSession, initialInvitations, welcomeMsg) {
    const nextStore = `aarogyan.encryptedCredential.${nextSession.user.userId}`;
    setSession(nextSession);
    setInvitations(Array.isArray(initialInvitations) ? initialInvitations : []);
    setPin('');
    setCredential(null);
    setRegistryInfo(null);
    setLastClaimedInfo(null);
    setProofBundle(null);
    setProofStage('idle');
    setLastSubmission(null);
    setShowImport(false);
    setHasSavedVault(Boolean(localStorage.getItem(nextStore)));
    setActiveTab('inbox');
    notify(welcomeMsg || 'Signed in.', 'success');
  }

  function handleSignOut() {
    void stopScan();
    setSession(null);
    setInvitations([]);
    setPin('');
    setCredential(null);
    setRegistryInfo(null);
    setLastClaimedInfo(null);
    setProofBundle(null);
    setProofStage('idle');
    setLastSubmission(null);
    setImportText('');
    setShowImport(false);
    setStatus('');
    setHasSavedVault(Boolean(localStorage.getItem(LEGACY_STORE)));
  }

  const trial = trials.find((t) => String(t.id) === String(trialId));
  const activeRevision = trial?.schemaVersion === 2 ? trial.activeRevision : null;

  const credSchemaVersion = Number(
    credential?.credentialSubject?.credentialSchemaVersion || credential?.credentialSchemaVersion || 1
  );

  const hasReadyInvitation = useMemo(() => {
    const now = Date.now();
    return invitations.some((r) => r.status === 'ISSUED' && now < r.expires);
  }, [invitations]);

  const localEval = useMemo(() => {
    if (!credential || !trial) return null;
    if (trial.schemaVersion !== 2 || !activeRevision?.criteria) return null;
    return evaluateCriteriaLocally(activeRevision.criteria, credential.credentialSubject);
  }, [credential, trial, activeRevision]);

  async function verifyAndLoad(vc) {
    if (!vc?.credentialSubject || !vc?.proof) throw new Error('Invalid credential format.');
    const recovered = verifyMessage(vc.proof.payloadHash, vc.proof.signature);
    const calculated = keccak256(toUtf8Bytes(canonical(vc.credentialSubject)));
    if (
      recovered.toLowerCase() !== vc.proof.verificationMethod.toLowerCase() ||
      calculated !== vc.proof.payloadHash
    ) {
      throw new Error('Hospital credential signature validation failed.');
    }
    if (vc.validUntil && new Date(vc.validUntil).getTime() <= Date.now()) {
      setRegistryInfo((prev) => ({ ...(prev || {}), status: 'EXPIRED' }));
      throw new Error('Hospital credential has expired.');
    }
    const id = vc.credentialSubject.credentialId;
    let resolvedVc = vc;
    let meta = null;
    if (id) {
      const r = await fetch(`${API}/api/credentials/${encodeURIComponent(id)}/status`);
      const x = await r.json();
      if (!r.ok) throw new Error(x.error || 'Credential status could not be verified.');
      meta = x;
      setRegistryInfo(x);
      if (x.payloadHash !== calculated || Date.parse(x.expiresAt) <= Date.now()) {
        throw new Error('Registry signature or expiry mismatch');
      }
      if (x.status !== 'ACTIVE') throw new Error(`Credential status is ${x.status}.`);
      if (
        vc.issuerOrganizationId &&
        x.issuerOrganizationId &&
        String(vc.issuerOrganizationId) !== String(x.issuerOrganizationId)
      ) {
        throw new Error('Credential issuer organization does not match the registry.');
      }
      if (vc.issuerName && x.issuerName && String(vc.issuerName) !== String(x.issuerName)) {
        throw new Error('Credential issuer name does not match the registry.');
      }
      resolvedVc = {
        ...vc,
        issuerName: x.issuerName || vc.issuerName || 'Unknown hospital',
        issuerOrganizationId: x.issuerOrganizationId || vc.issuerOrganizationId || null,
        issuerHospitalId: x.issuerHospitalId || vc.issuerHospitalId || null,
      };
    } else {
      setRegistryInfo({ status: 'ACTIVE' });
    }
    setCredential(resolvedVc);
    setProofBundle(null);
    setProofStage('idle');
    setLastSubmission(null);
    setShowImport(false);
    notify(`Hospital signature and status verified. Credential ${id || ''} loaded locally.`, 'success');
    return { resolvedVc, meta };
  }

  async function refreshCredentialStatus() {
    const id = credential?.credentialSubject?.credentialId;
    if (!id) return;
    try {
      const r = await fetch(`${API}/api/credentials/${encodeURIComponent(id)}/status`);
      const x = await r.json();
      if (!r.ok) throw new Error(x.error || 'Could not query registry status.');
      const expired = credential.validUntil && new Date(credential.validUntil).getTime() <= Date.now();
      const effectiveStatus = expired ? 'EXPIRED' : x.status;
      setRegistryInfo({ ...x, status: effectiveStatus });
      notify(`Registry status checked: ${effectiveStatus}.`, effectiveStatus === 'ACTIVE' ? 'success' : 'error');
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function loadDemo() {
    try {
      const subject = {
        age: 42,
        fastingGlucoseMgDl: 110,
        diagnosisCode: 101,
        hba1c: 6.8,
        bmi: 24.5,
        sex: 'Female',
        pregnantStatus: 'false',
        cancerStatus: 'false',
      };
      const r = await fetch(`${API}/api/issuer/demo-credential`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subject),
      });
      const vc = await r.json();
      if (!r.ok) throw new Error(vc.error || 'Credential issue failed');
      await verifyAndLoad(vc);
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function importCredential() {
    try {
      await verifyAndLoad(await resolveTransfer(importText, session?.token));
      setImportText('');
    } catch (e) {
      notify(`Import failed: ${e.message}`, 'error');
    }
  }

  async function save() {
    if (!credential) return notify('Load or unlock a credential first.', 'error');
    if (!pin || pin === '1234' || pin.length < 6) {
      return notify('Set a local wallet PIN of at least 6 characters (not 1234) before encrypting.', 'error');
    }
    localStorage.setItem(STORE, JSON.stringify(await encryptJson(credential, pin)));
    setHasSavedVault(true);
    setLastClaimedInfo({
      issuerName: credential.issuerName || credential.issuer?.name || credential.issuer || null,
      validUntil: credential.validUntil || null,
    });
    setCredential(null);
    setProofBundle(null);
    setProofStage('idle');
    setLastSubmission(null);
    setRegistryInfo(null);
    notify('Credential encrypted and locked on this device. Enter your local PIN to unlock.', 'success');
  }

  async function unlock() {
    try {
      const b = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (!b) return notify('No saved credential found in this browser.', 'error');
      const vc = await decryptJson(b, pin);
      await verifyAndLoad(vc);
    } catch (e) {
      notify(`Could not unlock credential: ${e.message}`, 'error');
    }
  }

  async function stopScan() {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner) {
      try {
        if (scanner.isScanning) await scanner.stop();
      } catch {}
      try {
        scanner.clear();
      } catch {}
    }
    setScanning(false);
  }

  async function startScan() {
    if (!window.isSecureContext) {
      return notify(
        'Camera scanning needs HTTPS on mobile. Open the Patient Wallet through your HTTPS tunnel, then try again.',
        'error'
      );
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return notify(
        'Camera access is unavailable in this browser. Paste the transfer code or import JSON instead.',
        'error'
      );
    }
    await stopScan();
    setScanning(true);
    setActiveTab('vault');
    notify('Starting camera… Allow camera permission when Chrome asks.', 'info');
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const scanner = new Html5Qrcode('aarogyan-qr-reader', false);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
        async (decodedText) => {
          try {
            notify('QR detected. Claiming signed hospital credential…', 'info');
            const vc = await resolveTransfer(decodedText, session?.token);
            await stopScan();
            await verifyAndLoad(vc);
            notify('Hospital QR scanned. Credential signature and status verified.', 'success');
          } catch (e) {
            await stopScan();
            notify(`QR read, but credential import failed: ${e.message}`, 'error');
          }
        },
        () => {}
      );
      notify('Camera ready. Point it at the Hospital Portal QR code.', 'info');
    } catch (e) {
      await stopScan();
      const name = e?.name || '';
      const msg = String(e?.message || e || 'Unknown camera error');
      if (name === 'NotAllowedError' || /permission|denied/i.test(msg)) {
        notify('Camera permission was denied. In Chrome, allow Camera for this HTTPS site and try again.', 'error');
      } else if (name === 'NotFoundError' || /not found|no camera/i.test(msg)) {
        notify('No usable camera was found on this device.', 'error');
      } else {
        notify(`Camera scan failed: ${msg}`, 'error');
      }
    }
  }

  async function prove() {
    if (!credential || !trial) return notify('Unlock or claim a credential and choose a trial.', 'error');
    let verified;
    try {
      verified = await verifyAndLoad(credential);
    } catch (e) {
      return notify(e.message, 'error');
    }

    const s = credential.credentialSubject;
    const ephemeral = Wallet.createRandom().address;

    // Schema v1 Legacy Path
    if (trial.schemaVersion !== 2) {
      if (credSchemaVersion !== 1) {
        setProofStage('not_eligible');
        return notify(
          'This trial uses Legacy v1 fixed schema and cannot verify a Schema v2 credential. Select a Schema v2 trial.',
          'error'
        );
      }
      if (!legacyEligible(s, trial)) {
        setProofBundle(null);
        setProofStage('not_eligible');
        return notify('Not eligible for this legacy trial. No proof submitted.', 'error');
      }
      if (ZK_ENABLED) {
        setProofStage('generating');
        notify('Generating legacy v1 Groth16 proof locally…', 'info');
        try {
          const input = {
            age: s.age,
            biomarker: s.biomarker,
            diagnosisCode: s.diagnosisCode,
            salt: s.salt,
            minAge: trial.minAge,
            maxAge: trial.maxAge,
            minBiomarker: trial.minBiomarker,
            maxBiomarker: trial.maxBiomarker,
            requiredDiagnosis: trial.requiredDiagnosis,
            trialId: trial.id,
          };
          const { proof, publicSignals } = await groth16.fullProve(
            input,
            '/zk/eligibility.wasm',
            '/zk/eligibility_final.zkey'
          );
          setProofBundle({
            schemaVersion: 1,
            trialId: trial.id,
            credentialId: s.credentialId,
            ephemeralPatient: ephemeral,
            proof,
            publicSignals,
            mode: 'zk',
          });
          setProofStage('ready');
          notify('Legacy v1 Groth16 proof generated locally.', 'success');
        } catch (e) {
          setProofStage('idle');
          notify(`ZK generation failed: ${e.message}`, 'error');
        }
      } else {
        const commitment =
          verified?.meta?.credentialCommitment ||
          BigInt(
            '0x' + [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('')
          ).toString();
        setProofBundle({
          schemaVersion: 1,
          trialId: trial.id,
          credentialId: s.credentialId,
          ephemeralPatient: ephemeral,
          proof: { demo: true },
          publicSignals: [
            String(commitment),
            String(trial.minAge),
            String(trial.maxAge),
            String(trial.minBiomarker),
            String(trial.maxBiomarker),
            String(trial.requiredDiagnosis),
            String(trial.id),
          ],
          mode: 'demo',
        });
        setProofStage('ready');
        notify('Legacy v1 Demo proof envelope created locally.', 'success');
      }
      return;
    }

    // Schema v2 Versioned Flexible Criteria Path
    if (credSchemaVersion !== 2) {
      setProofStage('not_eligible');
      return notify(
        'This credential uses Legacy v1 schema. Please obtain a Schema v2 hospital credential for versioned trials.',
        'error'
      );
    }

    if (!activeRevision || activeRevision.status !== 'PUBLISHED') {
      setProofStage('not_eligible');
      return notify('Selected trial has no published criteria revision yet.', 'error');
    }

    const computedHash = sha256Hex(canonicalJson(activeRevision.criteria));
    if (computedHash !== activeRevision.criteriaHash) {
      return notify('Criteria integrity hash mismatch! Refusing to generate proof.', 'error');
    }

    if (activeRevision.zkRuleCount === 0) {
      setProofStage('not_eligible');
      return notify(
        'This trial revision has only human-review / unsupported rules and cannot be ZK-proven.',
        'error'
      );
    }

    const evaluation = evaluateCriteriaLocally(activeRevision.criteria, s);
    if (!evaluation.zkEligible) {
      setProofBundle(null);
      setProofStage('not_eligible');
      return notify(
        evaluation.hasMissingRequiredAttr
          ? 'Credential is missing a required hospital-verified attribute for this trial.'
          : 'Not eligible for the ZK-verifiable rules of this trial. No proof submitted.',
        'error'
      );
    }

    if (ZK_ENABLED) {
      setProofStage('generating');
      notify(`Generating Schema v2 Groth16 proof locally for Trial #${trial.id} Rev #${activeRevision.revision}…`, 'info');
      try {
        const { values, present } = extractCredentialSlots(s);
        const c = activeRevision.compiledRules;
        const input = {
          values,
          present,
          salt: s.salt,
          rootOp: c.rootOp,
          groupActive: c.groupActive,
          groupOp: c.groupOp,
          inGroup: c.inGroup,
          ruleActive: c.ruleActive,
          ruleAttr: c.ruleAttr,
          ruleOp: c.ruleOp,
          ruleParams: c.ruleParams,
          trialId: String(trial.id),
          revision: String(activeRevision.revision),
          criteriaHashField: String(activeRevision.criteriaHashField),
          rulesCommitment: String(activeRevision.rulesCommitment),
        };
        const { proof, publicSignals } = await groth16.fullProve(
          input,
          '/zk/eligibility_v2.wasm',
          '/zk/eligibility_v2_final.zkey'
        );
        setProofBundle({
          schemaVersion: 2,
          trialId: trial.id,
          revision: activeRevision.revision,
          credentialId: s.credentialId,
          ephemeralPatient: ephemeral,
          proof,
          publicSignals,
          mode: 'zk',
        });
        setProofStage('ready');
        notify(
          evaluation.hasReviewRules
            ? 'Real Groth16 proof generated for ZK rules; human-review criteria remain unverified until coordinator review.'
            : 'Real Groth16 proof generated locally for all criteria! Raw clinical data never left this browser.',
          'success'
        );
      } catch (e) {
        setProofStage('idle');
        notify(`ZK generation failed: ${e.message}`, 'error');
      }
    } else {
      const commitment = verified?.meta?.credentialCommitment;
      if (!commitment) {
        return notify('Could not resolve credential commitment from registry.', 'error');
      }
      setProofBundle({
        schemaVersion: 2,
        trialId: trial.id,
        revision: activeRevision.revision,
        credentialId: s.credentialId,
        ephemeralPatient: ephemeral,
        proof: { demo: true },
        publicSignals: [
          String(commitment),
          String(trial.id),
          String(activeRevision.revision),
          String(activeRevision.criteriaHashField),
          String(activeRevision.rulesCommitment),
        ],
        mode: 'demo',
      });
      setProofStage('ready');
      notify(
        evaluation.hasReviewRules
          ? 'Demo proof envelope created for ZK subset (trial still requires human review). Enable VITE_ZK_ENABLED=true for real ZK.'
          : 'Eligible. Demo proof envelope created locally for Revision #' +
              activeRevision.revision +
              '. Enable VITE_ZK_ENABLED=true for cryptographic verification.',
        'success'
      );
    }
  }

  async function submit() {
    if (!proofBundle) return notify('Generate a proof first.', 'error');
    try {
      const r = await fetch(`${API}/api/matches/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.token || ''}` },
        body: JSON.stringify(proofBundle),
      });
      const x = await r.json();
      if (r.ok) {
        setProofStage('submitted');
        setLastSubmission({
          matchId: x.matchId,
          eligibilityStatus: x.eligibilityStatus,
          verification: x.verification,
          trialId: proofBundle.trialId,
          revision: proofBundle.revision || null,
        });
        notify(
          `Anonymous match accepted (${x.eligibilityStatus}): ${String(x.matchId).slice(0, 24)}…`,
          'success'
        );
      } else {
        notify(x.error || 'Submission failed', 'error');
      }
    } catch (e) {
      notify(e.message || 'Submission failed', 'error');
    }
  }

  function jumpToSection(tab, id) {
    setActiveTab(tab);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const proofProgressPct =
    proofStage === 'generating' ? 65 : proofStage === 'ready' || proofStage === 'submitted' ? 100 : 0;

  const proofLabel =
    proofStage === 'generating'
      ? ZK_ENABLED
        ? 'GENERATING_GROTH16_PROOF_LOCALLY...'
        : 'BUILDING_DEMO_PROOF_LOCALLY...'
      : proofStage === 'ready'
      ? ZK_ENABLED
        ? 'GROTH16_PROOF_READY // REV_BOUND'
        : 'DEMO_ENVELOPE_READY // NOT_CRYPTOGRAPHIC'
      : proofStage === 'submitted'
      ? 'ANONYMOUS_PROOF_SUBMITTED // MATCH_CONFIRMED'
      : proofStage === 'not_eligible'
      ? 'CANNOT_PROVE_ELIGIBILITY'
      : 'LOCAL_ZK_CIRCUIT: IDLE';

  const effectiveCredStatus =
    credential?.validUntil && new Date(credential.validUntil).getTime() <= Date.now()
      ? 'EXPIRED'
      : registryInfo?.status || 'ACTIVE';

  const pinValid = Boolean(pin && pin !== '1234' && pin.length >= 6);

  return (
    <div className="cyber-shell">
      <div className="ambient-glows" aria-hidden="true">
        <div className="ambient-glow ambient-glow--cyan" />
        <div className="ambient-glow ambient-glow--violet" />
      </div>

      {/* Top Command Bar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-cluster">
            <div className="brand-mark">
              <IconEncrypted size={20} />
            </div>
            <div className="brand-titles">
              <span className="brand-title">AAROGYAN // Patient Wallet</span>
              <span className="brand-sub">
                {session && credential?.credentialSubject?.credentialId
                  ? `CREDENTIAL: ${credential.credentialSubject.credentialId} (v${credSchemaVersion})`
                  : 'ZK_CLINICAL_TRUST // LOCAL_DEVICE_VAULT'}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <span
              className={`status-pill ${ZK_ENABLED ? 'status-pill--lime' : 'status-pill--warning'}`}
              role="status"
            >
              <span className="status-dot" />
              {ZK_ENABLED ? 'REAL_ZK_MODE' : 'DEMO_MODE'}
            </span>
            {!session ? (
              <span className="status-pill status-pill--cyan">AUTH_REQUIRED</span>
            ) : (
              <span className={`status-pill ${credential ? 'status-pill--cyan' : ''}`}>
                {credential ? 'VAULT_UNLOCKED' : hasSavedVault ? 'VAULT_ENCRYPTED' : 'NO_SAVED_VAULT'}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Logged-Out State: Focused Sign-In / Invitation Activation Only */}
      {!session ? (
        <PatientAuth onAuthenticated={handleAuthenticated} />
      ) : (
        <main className="page-main">
          {/* Compact Signed-In Account Header */}
          <section className="account-header-bar" aria-label="Signed-in account">
            <div className="account-header-copy">
              <span className="eyebrow-mono">PORTAL_01 // PATIENT PRIVACY WALLET</span>
              <h1 className="headline-md" style={{ margin: 0 }}>
                Patient Privacy Wallet
              </h1>
              <p className="body-muted" style={{ fontSize: '13.5px' }}>
                Accept hospital invitations, store your signed credential encrypted on this device, and submit anonymous trial eligibility proofs.
              </p>
            </div>

            <div className="account-header-actions">
              <span className="status-pill status-pill--lime" title={`Account ID: ${session.user.userId}`}>
                <span className="status-dot" />
                SIGNED IN · {String(session.user.userId).slice(0, 8)}…
              </span>
              <button type="button" className="btn btn--danger-soft btn--sm" onClick={handleSignOut}>
                <IconLogout size={15} />
                Sign out
              </button>
            </div>
          </section>

          {status && (
            <div
              className={`callout-banner callout-banner--${
                statusTone === 'error' ? 'error' : statusTone === 'success' ? 'success' : 'cyan'
              }`}
              role="status"
            >
              <IconInfo size={17} />
              <span style={{ flex: 1 }}>{status}</span>
              <button type="button" className="btn btn--sm" onClick={() => setStatus('')}>
                Dismiss
              </button>
            </div>
          )}

          {/* Compact, Secondary Invitation Inbox */}
          <Inbox
            session={session}
            invitations={invitations}
            onInvitationsChange={setInvitations}
            pin={pin}
            onPin={setPin}
            credential={credential}
            effectiveCredStatus={effectiveCredStatus}
            hasSavedVault={hasSavedVault}
            lastClaimedInfo={lastClaimedInfo}
            onClaim={async (vc) => {
              if (!pin || pin === '1234' || pin.length < 6) {
                throw new Error('Set a local wallet PIN of at least 6 characters (not 1234) before claiming.');
              }
              if (
                localStorage.getItem(STORE) &&
                !window.confirm('This wallet currently stores one credential. Replace the existing credential?')
              ) {
                throw new Error('Claim cancelled; existing wallet preserved.');
              }
              const { resolvedVc } = await verifyAndLoad(vc);
              localStorage.setItem(STORE, JSON.stringify(await encryptJson(resolvedVc, pin)));
              setHasSavedVault(true);
              setLastClaimedInfo({
                issuerName: resolvedVc.issuerName || resolvedVc.issuer?.name || resolvedVc.issuer || null,
                validUntil: resolvedVc.validUntil || null,
              });
            }}
          />

          {/* Main Two-Column Desktop Workspace: Patient Wallet | Trial Eligibility */}
          <div className="patient-vault-grid">
            {/* Left Column: Patient Wallet */}
            <section className="vault-col" id="vault-section" aria-label="Patient Wallet">
              <article className="surface-card surface-card--glass surface-card--cyan">
                <div className="card-header card-header--divided">
                  <div>
                    <span className="eyebrow-mono">LOCAL DEVICE VAULT</span>
                    <h2 className="headline-md">Patient Wallet</h2>
                  </div>
                  <span className={`status-pill ${credential ? 'status-pill--lime' : hasSavedVault ? 'status-pill--cyan' : ''}`}>
                    {credential ? 'UNLOCKED' : hasSavedVault ? 'ENCRYPTED' : 'EMPTY'}
                  </span>
                </div>

                <div className="wallet-security-note">
                  <IconEncrypted size={18} />
                  <span className="body-muted" style={{ fontSize: '12.5px' }}>
                    Stored encrypted on this device with AES-256-GCM using your local wallet PIN (PBKDF2). Raw medical attributes never leave this browser.
                  </span>
                </div>

                {!credential ? (
                  <div className="form-stack">
                    <label className="field-group">
                      <span className="field-label">Local wallet PIN</span>
                      <div className="input-icon-wrap">
                        <span className="input-icon">
                          <IconFingerprint size={17} />
                        </span>
                        <input
                          className="input-control input-control--mono input-control--with-icon"
                          type="password"
                          autoComplete="off"
                          value={pin}
                          onChange={(e) => setPin(e.target.value)}
                          placeholder={hasSavedVault ? 'Enter your local wallet PIN' : 'Set a 6+ character local device PIN'}
                        />
                      </div>
                      <span className="field-hint">
                        {hasSavedVault
                          ? 'Encrypted credential found in this browser. Enter your device PIN to unlock (not your account password).'
                          : 'Encrypts credentials on this device only — separate from your account password.'}
                      </span>
                    </label>

                    {hasSavedVault ? (
                      <button type="button" className="btn btn--cyan btn--lg btn--full" onClick={unlock}>
                        <IconLockOpen size={18} />
                        Unlock Local Wallet
                      </button>
                    ) : (
                      <div className="callout-banner callout-banner--cyan">
                        <IconInfo size={16} />
                        <span style={{ fontSize: '12.5px' }}>
                          {hasReadyInvitation
                            ? 'Enter a 6+ character local PIN above, then click Claim to Wallet in your invitation inbox.'
                            : 'No credential unlocked yet. Accept and claim an invitation above, or import a hospital code below.'}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="form-stack">
                    {/* Credential Status & Sealed Clinical Attributes */}
                    <div className="card-header">
                      <div>
                        <span className="eyebrow-mono" style={{ color: 'var(--on-surface-variant)' }}>
                          CREDENTIAL_STATUS // SCHEMA_V{credSchemaVersion}
                        </span>
                        <h3 className="headline-sm" style={{ marginTop: '4px' }}>
                          {credential.issuerName || credential.issuer?.name || credential.issuer || 'Unknown hospital'}
                        </h3>
                        <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          ID: {credential.credentialSubject.credentialId}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span
                          className={`status-pill ${
                            effectiveCredStatus === 'ACTIVE'
                              ? 'status-pill--success'
                              : effectiveCredStatus === 'EXPIRED'
                              ? 'status-pill--warning'
                              : 'status-pill--error'
                          }`}
                        >
                          {effectiveCredStatus}
                        </span>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={refreshCredentialStatus}
                          title="Verify status against Trust Registry"
                          aria-label="Verify credential status against Trust Registry"
                        >
                          <IconRefresh size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="credential-attrs">
                      <div className="cred-attr">
                        <span className="cred-attr-k">Patient</span>
                        <span className="cred-attr-v">{credential.credentialSubject.patientName}</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Age (ZK)</span>
                        <span className="cred-attr-v tabular-nums">{credential.credentialSubject.age} yrs</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Fasting Glucose (ZK)</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.fastingGlucoseMgDl ?? credential.credentialSubject.biomarker} mg/dL
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Diagnosis Code (ZK)</span>
                        <span className="cred-attr-v tabular-nums">{credential.credentialSubject.diagnosisCode}</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">HbA1c (ZK if present)</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.hba1c != null
                            ? `${credential.credentialSubject.hba1c}%`
                            : 'Not verified'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">BMI (ZK if present)</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.bmi != null
                            ? `${credential.credentialSubject.bmi} kg/m²`
                            : 'Not verified'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Sex (ZK if present)</span>
                        <span className="cred-attr-v">{credential.credentialSubject.sex || 'Not provided'}</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Lab Date (ZK if present)</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.labDate || 'Not provided'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Pregnant / Cancer (ZK if verified)</span>
                        <span className="cred-attr-v">
                          Pregnant:{' '}
                          {credential.credentialSubject.pregnantStatus ||
                            (credential.credentialSubject.pregnant ? 'true' : 'unknown')}{' '}
                          · Cancer:{' '}
                          {credential.credentialSubject.cancerStatus ||
                            (credential.credentialSubject.cancer ? 'true' : 'unknown')}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Region / Citizenship (Review-only)</span>
                        <span className="cred-attr-v">
                          {credential.credentialSubject.region || '—'} / {credential.credentialSubject.citizenship || '—'}
                        </span>
                      </div>
                    </div>

                    {credential.validUntil && (
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          paddingTop: '10px',
                          borderTop: '1px solid var(--outline-variant)',
                        }}
                      >
                        <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          SIG: ETHEREUM_PERSONAL_2026
                        </span>
                        <span className="mono-sm tabular-nums" style={{ color: 'var(--accent-cyan)' }}>
                          VALID UNTIL: {new Date(credential.validUntil).toLocaleDateString()}
                        </span>
                      </div>
                    )}

                    <div
                      className="form-stack"
                      style={{ paddingTop: '12px', borderTop: '1px solid var(--outline-variant)' }}
                    >
                      <label className="field-group">
                        <span className="field-label">Local wallet PIN (encrypt &amp; lock)</span>
                        <input
                          className="input-control input-control--mono"
                          type="password"
                          autoComplete="off"
                          value={pin}
                          onChange={(e) => setPin(e.target.value)}
                          placeholder="At least 6 characters (not 1234)"
                        />
                        <span className="field-hint">
                          Used only to encrypt this wallet locally. Separate from your account password.
                        </span>
                      </label>
                      <button type="button" className="btn btn--full" disabled={!pinValid} onClick={save}>
                        <IconLock size={16} />
                        Encrypt &amp; Lock on This Device
                      </button>
                    </div>
                  </div>
                )}

                {/* Fallback Manual QR / Transfer-Code Import */}
                <div className="manual-import-box" id="scan-section">
                  <div className="manual-import-header">
                    <div>
                      <span className="field-label">Fallback: Manual QR or transfer-code import</span>
                      <p className="field-hint" style={{ margin: '2px 0 0' }}>
                        Fallback only — primary credential delivery uses your emailed invitation and inbox above.
                      </p>
                    </div>
                  </div>

                  <div className="manual-import-actions">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => (scanning ? void stopScan() : void startScan())}
                    >
                      <IconQrScanner size={15} />
                      {scanning ? 'Stop Camera' : 'Scan Hospital QR'}
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm"
                      aria-expanded={showImport}
                      onClick={() => setShowImport((v) => !v)}
                    >
                      <IconPin size={15} />
                      {showImport ? 'Hide Code Import' : 'Paste Transfer Code / JSON'}
                    </button>
                    <button type="button" className="btn btn--sm" onClick={loadDemo}>
                      <IconMemory size={15} />
                      Load Demo Credential
                    </button>
                  </div>

                  {scanning && (
                    <div className="scanner-box">
                      <div id="aarogyan-qr-reader" />
                      <p className="field-hint" style={{ margin: 0 }}>
                        Use the rear camera and keep the full hospital QR inside the square.
                      </p>
                      <button type="button" className="btn btn--danger-soft btn--full" onClick={() => void stopScan()}>
                        Stop Camera
                      </button>
                    </div>
                  )}

                  {showImport && (
                    <div className="form-stack">
                      <label className="field-group">
                        <span className="field-label">Transfer Code / Credential JSON</span>
                        <textarea
                          className="input-control input-control--mono"
                          rows={3}
                          value={importText}
                          onChange={(e) => setImportText(e.target.value)}
                          placeholder="aarogyan-claim:… or aarogyan-vc:… or paste credential JSON"
                        />
                      </label>
                      <button type="button" className="btn btn--full" onClick={importCredential}>
                        <IconPin size={16} />
                        Verify &amp; Import Credential
                      </button>
                    </div>
                  )}
                </div>
              </article>
            </section>

            {/* Right Column: Trial Eligibility */}
            <section className="vault-col" id="trials-section" aria-label="Trial Eligibility">
              <article className="surface-card">
                <div className="card-header card-header--divided">
                  <div>
                    <span className="eyebrow-mono">LOCAL ELIGIBILITY &amp; PROVER</span>
                    <h2 className="headline-md">Trial Eligibility</h2>
                  </div>
                  <span className="mono-sm" style={{ color: 'var(--accent-lime)' }}>
                    {trials.length} OPEN {trials.length === 1 ? 'TRIAL' : 'TRIALS'}
                  </span>
                </div>

                {!ZK_ENABLED ? (
                  <div className="callout-banner callout-banner--warning">
                    <IconInfo size={17} />
                    <span style={{ fontSize: '12.5px' }}>
                      <strong>Demo Mode:</strong> proofs use a simulated demo envelope unless{' '}
                      <code>VITE_ZK_ENABLED=true</code>.
                    </span>
                  </div>
                ) : (
                  <div className="callout-banner callout-banner--lime">
                    <IconShieldLock size={17} />
                    <span style={{ fontSize: '12.5px' }}>
                      <strong>Real Groth16 ZK active:</strong> eligibility proofs are generated cryptographically on this device.
                    </span>
                  </div>
                )}

                <label className="field-group">
                  <span className="field-label">Available Clinical Trials</span>
                  <select
                    className="input-control"
                    value={trialId}
                    onChange={(e) => {
                      setTrialId(e.target.value);
                      setProofBundle(null);
                      setProofStage('idle');
                      setLastSubmission(null);
                    }}
                  >
                    {trials.length === 0 && <option value="">No open trials available</option>}
                    {trials.map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.id} — {t.title} ({t.schemaVersion === 2 ? `v2 Rev #${t.activeRevision?.revision || 1}` : 'Legacy v1'})
                      </option>
                    ))}
                  </select>
                </label>

                {trial && (
                  <>
                    <div className="card-header">
                      <div>
                        <span className="eyebrow-mono">
                          TRIAL #{trial.id} · {trial.schemaVersion === 2 ? `REVISION #${activeRevision?.revision || '?'}` : 'LEGACY_V1'}
                        </span>
                        <h3 className="headline-sm" style={{ marginTop: '2px' }}>
                          {trial.title}
                        </h3>
                        <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          SPONSOR: {trial.sponsor}
                        </span>
                      </div>
                      <span className={`status-pill ${trial.schemaVersion === 2 ? 'status-pill--lime' : 'status-pill--cyan'}`}>
                        {trial.schemaVersion === 2 ? 'SCHEMA_V2' : 'LEGACY_V1'}
                      </span>
                    </div>

                    {trial.protocolDescription && (
                      <p className="body-muted" style={{ fontSize: '12.5px' }}>
                        {trial.protocolDescription}
                      </p>
                    )}

                    {trial.schemaVersion === 1 ? (
                      <div className="criteria-pills">
                        <div className="criteria-pill">
                          <span className="cred-attr-k">Age Range</span>
                          <span className="cred-attr-v tabular-nums">
                            {trial.minAge}–{trial.maxAge}
                          </span>
                        </div>
                        <div className="criteria-pill">
                          <span className="cred-attr-k">Glucose (mg/dL)</span>
                          <span className="cred-attr-v tabular-nums">
                            {trial.minBiomarker}–{trial.maxBiomarker}
                          </span>
                        </div>
                        <div className="criteria-pill">
                          <span className="cred-attr-k">Diagnosis</span>
                          <span className="cred-attr-v tabular-nums">{trial.requiredDiagnosis}</span>
                        </div>
                      </div>
                    ) : activeRevision ? (
                      <>
                        <div className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          CRITERIA HASH: {activeRevision.criteriaHash.slice(0, 18)}… · ROOT:{' '}
                          {activeRevision.criteria.rootOperator}
                        </div>

                        {localEval ? (
                          <div className="eval-list">
                            {localEval.groupResults.map((g, gi) => (
                              <div className="eval-group" key={g.id}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <strong className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                                    {gi > 0 ? `${activeRevision.criteria.rootOperator} ` : ''}
                                    {g.label} ({g.operator})
                                  </strong>
                                </div>
                                {g.ruleResults.map((r) => (
                                  <div className="eval-rule-row" key={r.id}>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                      <span style={{ fontSize: '12.5px', color: 'var(--on-surface)' }}>
                                        {formatRuleSummary(r)}
                                      </span>
                                      <span style={{ fontSize: '11px', color: 'var(--on-surface-variant)' }}>
                                        {r.reason}
                                      </span>
                                    </div>
                                    <span className={`status-pill ${outcomeBadgeClass(r.outcome)}`}>{r.outcome}</span>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="eval-list">
                            {activeRevision.criteria.groups.map((g, gi) => (
                              <div className="eval-group" key={g.id}>
                                <strong className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                                  {gi > 0 ? `${activeRevision.criteria.rootOperator} ` : ''}
                                  {g.label} ({g.operator})
                                </strong>
                                {g.rules.map((r) => (
                                  <div className="eval-rule-row" key={r.id}>
                                    <span style={{ fontSize: '12.5px', color: 'var(--on-surface)' }}>
                                      {formatRuleSummary(r)}
                                    </span>
                                    <span className="status-pill">CRITERION</span>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}

                        {localEval?.hasReviewRules && (
                          <div className="callout-banner callout-banner--warning">
                            <IconInfo size={16} />
                            <span style={{ fontSize: '12px' }}>
                              This trial includes criteria requiring human coordinator review. Your ZK proof only
                              verifies automated criteria; the match will be labeled{' '}
                              <strong>REQUIRES_HUMAN_REVIEW</strong>.
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="callout-banner callout-banner--warning">
                        <IconInfo size={16} />
                        <span>This trial has no published revision available for matching yet.</span>
                      </div>
                    )}
                  </>
                )}

                {!credential && (
                  <div className="callout-banner callout-banner--cyan">
                    <IconLock size={16} />
                    <span style={{ fontSize: '12.5px' }}>
                      Claim or unlock your credential in <strong>Patient Wallet</strong> to run the local eligibility check and generate a proof.
                    </span>
                  </div>
                )}

                <div className="proof-progress-box">
                  <div className="proof-progress-header">
                    <span
                      className="mono-sm"
                      style={{
                        color:
                          proofStage === 'ready' || proofStage === 'submitted'
                            ? 'var(--accent-lime)'
                            : proofStage === 'not_eligible'
                            ? 'var(--error)'
                            : 'var(--on-surface-variant)',
                      }}
                    >
                      {proofLabel}
                    </span>
                    <span className="mono-sm tabular-nums" style={{ color: 'var(--accent-cyan)' }}>
                      {proofProgressPct}%
                    </span>
                  </div>
                  <div className="proof-track">
                    <div
                      className={`proof-bar ${proofStage === 'not_eligible' ? 'proof-bar--error' : ''}`}
                      style={{ width: `${proofProgressPct}%` }}
                    />
                  </div>
                </div>

                {lastSubmission && (
                  <div className="callout-banner callout-banner--success" role="status">
                    <IconCheckCircle size={17} />
                    <span style={{ fontSize: '12.5px' }}>
                      <strong>Submitted anonymously</strong> ({lastSubmission.eligibilityStatus} · {lastSubmission.verification || (ZK_ENABLED ? 'ON_CHAIN' : 'DEMO')}) — Match ID{' '}
                      <code>{String(lastSubmission.matchId).slice(0, 20)}…</code>. Researchers receive match status only, never raw clinical values.
                    </span>
                  </div>
                )}

                <div className="form-stack">
                  <button
                    type="button"
                    className="btn btn--lime btn--lg btn--full"
                    onClick={prove}
                    disabled={
                      !credential ||
                      !trial ||
                      proofStage === 'generating' ||
                      (trial.schemaVersion === 2 && (!activeRevision || activeRevision.zkRuleCount === 0))
                    }
                  >
                    <IconMemory size={18} />
                    {proofStage === 'generating' ? 'Generating Local Proof…' : 'Check & Prove Locally'}
                  </button>

                  <button
                    type="button"
                    className="btn btn--cyan btn--lg btn--full"
                    disabled={!credential || !proofBundle}
                    onClick={submit}
                  >
                    <IconCheckCircle size={18} />
                    {proofStage === 'submitted' ? 'Anonymous Proof Submitted' : 'Submit Anonymous Proof'}
                  </button>
                </div>
              </article>
            </section>
          </div>
        </main>
      )}

      {session && (
        <nav aria-label="Wallet navigation" className="mobile-bottom-nav">
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'inbox' ? 'mobile-nav-btn--active' : ''}`}
            onClick={() => jumpToSection('inbox', 'inbox-section')}
          >
            <IconKey size={19} />
            <span>INBOX</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'vault' ? 'mobile-nav-btn--active' : ''}`}
            onClick={() => jumpToSection('vault', 'vault-section')}
          >
            <IconWallet size={19} />
            <span>WALLET</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'trials' ? 'mobile-nav-btn--active' : ''}`}
            onClick={() => jumpToSection('trials', 'trials-section')}
          >
            <IconScience size={19} />
            <span>TRIALS</span>
          </button>
        </nav>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
