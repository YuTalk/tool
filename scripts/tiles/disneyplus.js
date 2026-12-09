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
    "https://www.disneyplus.com/"
  );

  if (error) {
    $done({
      content: "Network Error",
      backgroundColor: "",
    });
    return;
  }

  const headers = response.headers || {};
  const finalUrl =
    headers["X-Originating-Url"] || headers["x-originating-url"] || "";
  if (finalUrl.toLowerCase().includes("unavailable")) {
    $done({
      content: "Not Available",
      backgroundColor: "",
    });
    return;
  }

  const lower = data.toLowerCase();
  if (
    lower.includes("not available in your region") ||
    lower.includes("is not available in your country")
  ) {
    $done({
      content: "Not Available",
      backgroundColor: "",
    });
    return;
  }

  if (lower.includes("disney+")) {
    $done({
      content: "Available",
      backgroundColor: "#113CCF",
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
