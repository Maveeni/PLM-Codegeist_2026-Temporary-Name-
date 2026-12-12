/** A fake @forge/api. Each test decides what Jira answers. */

export const jira = {
  calls: [],
  handler: null,
  reset(handler) {
    this.calls = [];
    this.handler = handler;
  },
};

/** Like the real route tag: URL-encodes every inserted value. */
export const route = (strings, ...values) =>
  strings.reduce((path, part, i) => path + encodeURIComponent(values[i - 1]) + part);

export const isExpectedError = () => false;

/** Builds the small part of a fetch Response that our code uses. */
export const reply = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

export default {
  asUser: () => ({
    requestJira: async (path, options = {}) => {
      const call = { path, method: options.method ?? 'GET', body: options.body };
      jira.calls.push(call);
      return jira.handler(call);
    },
  }),
};
