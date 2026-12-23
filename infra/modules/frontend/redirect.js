// CloudFront function: sends every address but the main one there, keeping the
// path, so old links and class invites still work.
function handler(event) {
  var request = event.request;
  if (request.headers.host.value === "${domain}") return request;

  var query = [];
  for (var key in request.querystring) {
    var item = request.querystring[key];
    (item.multiValue || [item]).forEach(function (v) {
      query.push(v.value === "" ? key : key + "=" + v.value);
    });
  }

  return {
    statusCode: 301,
    statusDescription: "Moved Permanently",
    headers: {
      location: {
        value:
          "https://${domain}" +
          request.uri +
          (query.length ? "?" + query.join("&") : ""),
      },
      "cache-control": { value: "max-age=3600" },
    },
  };
}
