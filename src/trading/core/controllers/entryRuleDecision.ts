/** Volume part of checkBasicGlobalEntryRules; shared with native parity fixtures. */
export interface EntryRuleInputs {
    initialSize: number;
    volumes: number[];
}
export const evaluateEntryVolumeRules = (input: EntryRuleInputs) => {
    const { initialSize, volumes } = input;
    const messages: string[] = [];
    let multiplier = initialSize;
    if (volumes.length >= 3) {
        let maxIndex = 0;
        const lastClosedIndex = volumes.length - 2;
        for (let i = 1; i <= lastClosedIndex; i++) if (volumes[i] > volumes[maxIndex]) maxIndex = i;
        const start = maxIndex + 1 <= lastClosedIndex ? maxIndex + 1 : maxIndex;
        const max = Math.max(...volumes.slice(start));
        if (max < 150_000) {
            multiplier = initialSize * 0.5;
            messages.push(`did not meet minimum volume ${max} < 150K, using 50% size`);
        }
    }
    return { multiplier, messages };
};
