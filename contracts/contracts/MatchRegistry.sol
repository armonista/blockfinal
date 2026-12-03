// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IGroth16Verifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[7] calldata input
    ) external view returns (bool);
}

interface IGroth16VerifierV2 {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[5] calldata input
    ) external view returns (bool);
}

contract MatchRegistry {
    IGroth16Verifier public immutable verifier;
    IGroth16VerifierV2 public immutable verifierV2;
    mapping(bytes32 => bool) public matches;

    event MatchVerified(
        uint256 indexed trialId,
        address indexed ephemeralPatient,
        uint256 indexed credentialCommitment,
        bytes32 matchId
    );

    event MatchVerifiedV2(
        uint256 indexed trialId,
        uint256 indexed revision,
        uint256 criteriaHashField,
        uint256 rulesCommitment,
        address indexed ephemeralPatient,
        uint256 credentialCommitment,
        bytes32 matchId
    );

    constructor(address verifierAddress, address verifierV2Address) {
        require(verifierAddress != address(0) || verifierV2Address != address(0), "verifier=0");
        verifier = IGroth16Verifier(verifierAddress);
        verifierV2 = IGroth16VerifierV2(verifierV2Address);
    }

    function submitMatch(
        uint256 trialId,
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[7] calldata publicSignals,
        address ephemeralPatient
    ) external returns (bytes32 matchId) {
        require(address(verifier) != address(0), "verifierV1=0");
        require(ephemeralPatient != address(0), "patient=0");
        // Public-signal layout: [commitment,minAge,maxAge,minBio,maxBio,diagnosis,trialId]
        require(publicSignals[6] == trialId, "trial mismatch");
        require(verifier.verifyProof(a, b, c, publicSignals), "invalid proof");

        matchId = keccak256(
            abi.encodePacked(trialId, ephemeralPatient, publicSignals[0])
        );
        require(!matches[matchId], "duplicate match");
        matches[matchId] = true;

        emit MatchVerified(trialId, ephemeralPatient, publicSignals[0], matchId);
    }

    function submitMatchV2(
        uint256 trialId,
        uint256 revision,
        uint256 criteriaHashField,
        uint256 rulesCommitment,
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[5] calldata publicSignals,
        address ephemeralPatient
    ) external returns (bytes32 matchId) {
        require(address(verifierV2) != address(0), "verifierV2=0");
        require(ephemeralPatient != address(0), "patient=0");
        // Public-signal layout: [credentialCommitment, trialId, revision, criteriaHashField, rulesCommitment]
        require(publicSignals[1] == trialId, "trial mismatch");
        require(publicSignals[2] == revision, "revision mismatch");
        require(publicSignals[3] == criteriaHashField, "criteria hash mismatch");
        require(publicSignals[4] == rulesCommitment, "rules commitment mismatch");
        require(verifierV2.verifyProof(a, b, c, publicSignals), "invalid proof");

        matchId = keccak256(
            abi.encodePacked(trialId, revision, criteriaHashField, ephemeralPatient, publicSignals[0])
        );
        require(!matches[matchId], "duplicate match");
        matches[matchId] = true;

        emit MatchVerifiedV2(
            trialId,
            revision,
            criteriaHashField,
            rulesCommitment,
            ephemeralPatient,
            publicSignals[0],
            matchId
        );
    }
}
