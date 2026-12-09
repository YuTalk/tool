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
    "https://claude.ai/cdn-cgi/trace"
  );

  if (error) {
    $done({
      content: "Network Error",
      backgroundColor: "",
    });
    return;
  }

  const match = data.match(/loc=([A-Z]{2})/);
  if (!match) {
    $done({
      content: "Unknown Error",
      backgroundColor: "",
    });
    return;
  }

  const loc = match[1];
  const blocked = ["CN", "RU", "BY", "IR", "KP", "SY", "CU"];
  if (blocked.includes(loc)) {
    $done({
      content: "Not Available",
      backgroundColor: "",
    });
    return;
  }

  $done({
    content: `Available (${loc})`,
    backgroundColor: "#D97757",
  });
}

(async () => {
  main()
    .then((_) => {})
    .catch((error) => {
      $done({});
    });
})();
