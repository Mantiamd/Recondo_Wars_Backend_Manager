// Screens call this after anything that moves the campaign on, so the guide is worked out again.
export const campaignChanged = (): void => void window.dispatchEvent(new Event('rwbm-changed'))
