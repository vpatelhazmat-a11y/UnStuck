/** "1 stone", "3 stones". Pass `many` when adding an "s" isn't enough. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
