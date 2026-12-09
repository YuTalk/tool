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
    "https://gemini.google.com/"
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
    lower.includes("not available") ||
    lower.includes("isn't available") ||
    lower.includes("not supported")
  ) {
    $done({
      content: "Not Available",
      backgroundColor: "",
    });
    return;
  }

  if (lower.includes("gemini")) {
    $done({
      content: "Available",
      backgroundColor: "#4285F4",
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
