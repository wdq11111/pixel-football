// 教练 AI（规格 command-cards-v1.md H 节）。占位：2.6 实现。
import type { Match, MatchCommand } from './match';
import type { Team } from './types';

export type CoachLevel = 'easy' | 'normal' | 'hard' | 'cardless';

export function coachCommands(_match: Match, _team: Team, _level: CoachLevel): MatchCommand[] {
  return [];
}
