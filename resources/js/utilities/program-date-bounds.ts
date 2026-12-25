import type { ProgramOutput } from '../powersync/programs.collection';

const YMD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** First and last day of the program, or null while the program or one of the two dates is missing. */
export function readProgramDateBounds(
    program: Pick<ProgramOutput, 'start_date' | 'end_date'> | null,
): { startYmd: string; endYmd: string } | null {
    const startYmd = String(program?.start_date ?? '').trim();
    const endYmd = String(program?.end_date ?? '').trim();

    return YMD_PATTERN.test(startYmd) && YMD_PATTERN.test(endYmd) ? { startYmd, endYmd } : null;
}
