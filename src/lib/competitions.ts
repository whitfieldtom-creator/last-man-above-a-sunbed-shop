// The FA Cup is stored as a League row so its fixtures hang off a competition
// like any other, but it is for the Score Predictor only. It is never a Last
// Man Standing league: nobody gets a life in it and it gets no LMS column.
// Anywhere that means "the LMS leagues" must use LMS_LEAGUE_WHERE.
export const CUP_COMPETITION = "FA Cup";

export const LMS_LEAGUE_WHERE = { name: { not: CUP_COMPETITION } };

// The API gives a cup tie's score after extra time (a shootout stays a draw),
// and no separate 90-minute score, so that's what predictions are judged on.
export const CUP_SCORING_NOTE =
  "FA Cup games are scored on the result after extra time, if it's played. Penalty shootouts don't count.";
