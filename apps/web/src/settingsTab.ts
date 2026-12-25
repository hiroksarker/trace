let asked = '';

/** Has Project settings open on this page the next time it shows. */
export const openSettings = (tab: string) => {
  asked = tab;
};

/** The page asked for, once. */
export const takeSettingsTab = () => {
  const tab = asked;
  // Kept until the settings are on screen, since React may start a component twice.
  setTimeout(() => (asked = ''), 1000);
  return tab;
};
