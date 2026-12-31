// Instagram embeds the signed-in user in its own pages as a "PolarisViewer" entry.
// Reading it there means the extension never has to call Instagram's API.
globalThis.findViewer = (jsonTexts) => {
  for (const text of jsonTexts) {
    if (!text.includes('"PolarisViewer"')) continue;
    let found = null;
    try {
      JSON.parse(text, (_key, value) => {
        if (Array.isArray(value) && value[0] === "PolarisViewer" && value[2]?.data?.username) found = value[2].data;
        return value;
      });
    } catch {
      continue;
    }
    if (found) {
      return {
        id: String(found.id),
        username: found.username,
        name: found.full_name || "",
        avatarUrl: found.profile_pic_url || "",
      };
    }
  }
  return null;
};
