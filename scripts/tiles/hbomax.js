async function request(method, params) {
  return new Promise((resolve, reject) => {
    const httpMethod = $httpClient[method.toLowerCase()];
    httpMethod(params, (error, response, data) => {
      resolve({ error, response, data });
    });
  });
}

async function main() {
  const { error, response, data } = await request(
    "GET",
    "https://www.max.com/"
  );

  if (error) {
    $done({
      content: "Network Error",
      backgroundColor: "",
    });
    return;
  }

  const lower = data.toLowerCase();
  if (
    lower.includes("not available in your region") ||
    lower.includes("uncharted territory")
  ) {
    $done({
      content: "Not Available",
      backgroundColor: "",
    });
    return;
  }

  if (lower.includes("access denied")) {
    $done({
      content: "Unknown Error",
      backgroundColor: "",
    });
    return;
  }

  if (lower.includes("hbo max") || lower.includes("warner bros")) {
    $done({
      content: "Available",
      backgroundColor: "#002BE7",
    });
    return;
  }

  $done({
    content: "Unknown Error",
    backgroundColor: "",
  });
}

(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({});
    });
})();
