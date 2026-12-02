export function scoreSetup(scores) {
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const label = total >= 13 ? 'High-quality setup' : total >= 11 ? 'Valid setup' : total >= 9 ? 'Developing' : total >= 6 ? 'Not ready' : 'Avoid';
  return { total, label, breakdown: scores, isValid: total >= 11 };
}

export function buildScore({ inZone, rejection, displacement, liquiditySwept, ltfAligned, htfAligned, roomToTarget }) {
  // Spec 9: 7 categories x 2 = 14. No points without evidence.
  return scoreSetup({
    location: inZone ? 2 : 0,
    rejection: rejection ? 2 : 0,
    displacement: displacement ? 2 : 0,
    liquidity: liquiditySwept ? 2 : 0,
    ltf: ltfAligned ? 2 : 0,
    htf: htfAligned ? 2 : 0,
    room: roomToTarget ? 2 : 0,
  });
}