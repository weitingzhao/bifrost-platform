/** The registered blocks a module of the Console draws (console/ui-blocks.json), as literal ids. Returns them as given;
 *  it exists so that the scanner (scripts/ui-blocks/scan.py) can find them. */
export const defineBlocks = <T extends string>(...ids: T[]): readonly T[] => ids
