export function scoreSetup(scores) {
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  // 8 categories x 2 = 16. SR is 8th category.
  const label = total >= 15 ? 'High-quality setup' : total >= 13 ? 'Valid setup' : total >= 11 ? 'Developing' : total >= 7 ? 'Not ready' : 'Avoid';
  return { total, label, breakdown: scores, isValid: total >= 13 };
}

export function buildScore({ inZone, rejection, displacement, liquiditySwept, ltfAligned, htfAligned, roomToTarget, srConfluence, srRejection }) {
  // SR rejection = +2, normal wick rejection = +1, no rejection = 0
  let rejectionScore = 0;
  if (srRejection?.rejected) rejectionScore = 2;
  else if (rejection) rejectionScore = 1;

  return scoreSetup({
    location: inZone ? 2 : 0,
    rejection: rejectionScore,
    displacement: displacement ? 2 : 0,
    liquidity: liquiditySwept ? 2 : 0,
    ltf: ltfAligned ? 2 : 0,
    htf: htfAligned ? 2 : 0,
    room: roomToTarget ? 2 : 0,
    sr: srConfluence?.atSR ? 2 : 0,
  });
}