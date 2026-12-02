export function gradeFromScore(total) {
  if (total >= 15) return 'A+';
  if (total >= 13) return 'A';
  if (total >= 11) return 'B';
  return 'C';
}

export function scoreSetup(scores) {
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  // 8 categories x 2 = 16. SR is 8th category.
  const grade = gradeFromScore(total);
  const label = total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  return { total, label, grade, breakdown: scores, isValid: total >= 13 };
}

export function buildScore({ inZone, rejection, displacement, liquiditySwept, ltfAligned, htfAligned, roomToTarget, srConfluence, srRejection, emaAligned, sessionAligned, breakoutRetest, sweepReversal }) {
  // SR rejection = +2, normal wick rejection = +1, no rejection = 0
  let rejectionScore = 0;
  if (srRejection?.rejected) rejectionScore = 2;
  else if (rejection) rejectionScore = 1;

  // New entry models count as confluence, not mandatory checklist:
  // Breakout+Retest boosts displacement, Sweep Reversal boosts liquidity
  const displacementScore = (displacement || breakoutRetest) ? 2 : 0;
  const liquidityScore = (liquiditySwept || sweepReversal?.isReversal) ? 2 : 0;

  // EMA + Session are confluence: they boost LTF/HTF if aligned, never block a trade alone
  const ltfScore = (ltfAligned || emaAligned || sessionAligned) ? 2 : 0;
  const htfScore = htfAligned ? 2 : 0;

  return scoreSetup({
    location: inZone ? 2 : 0,
    rejection: rejectionScore,
    displacement: displacementScore,
    liquidity: liquidityScore,
    ltf: ltfScore,
    htf: htfScore,
    room: roomToTarget ? 2 : 0,
    sr: srConfluence?.atSR ? 2 : 0,
  });
}