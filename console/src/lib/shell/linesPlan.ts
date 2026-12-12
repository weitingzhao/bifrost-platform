/**
 * Every line's plan and progress: the Lobby's lines-plan page, as a Console address (the Console sends #brief… to the
 * Lobby, lib/lobby.ts). It took the place of Work's plan, which read the old plan tree (5-approvals/I5). A leaf, so
 * that the route tables can name it without importing the Lobby's address logic.
 */
export const LINES_PLAN_HASH = '#brief?b=lines-plan'
