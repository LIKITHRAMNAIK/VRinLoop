
const loadSession = () => require("./session");

const createUser = (id) => ({
  _id: id,
  name: "Test User",
});

const createToken = (id, expired = false) => {
  const payload = btoa(
    JSON.stringify({
      id,
      exp: Math.floor(Date.now() / 1000) +
        (expired ? -3600 : 3600),
    })
  );

  return `header.${payload}.signature`;
};

let uuidCounter;

beforeEach(() => {
  jest.resetModules();

  localStorage.clear();
  sessionStorage.clear();

  uuidCounter = 0;

  Object.defineProperty(window, "crypto", {
  configurable: true,
  value: {
    randomUUID: jest.fn(
      () => `test-uuid-${++uuidCounter}`
    ),
  },
});

  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: jest.fn(
        async (name, options, callback) => callback()
      ),
    },
  });
});

test("guest session has no active token", () => {
  const session = loadSession();

  expect(session.getToken()).toBeNull();
  expect(session.getSessionId()).toBeNull();
  expect(session.isLoginTransitionPending()).toBe(false);
});

test("successful login creates an intentional transition", async () => {
  const session = loadSession();

  await session.saveSession(
    createToken("account-a"),
    createUser("account-a"),
    session.getSessionSnapshot()
  );

  expect(session.isLoginTransitionPending()).toBe(true);
});

test("old document cannot access newly saved credentials", async () => {
  const session = loadSession();

  await session.saveSession(
    createToken("account-a"),
    createUser("account-a"),
    session.getSessionSnapshot()
  );

  expect(session.getToken()).toBeNull();
  expect(session.getSessionId()).toBeNull();
  expect(session.getSessionUser()).toBeNull();
});

test("fresh document loads the saved session", async () => {
  const session = loadSession();
  const token = createToken("account-a");

  await session.saveSession(
    token,
    createUser("account-a"),
    session.getSessionSnapshot()
  );

  jest.resetModules();

  const freshSession = loadSession();

  expect(freshSession.getToken()).toBe(token);
  expect(freshSession.getSessionUser()._id).toBe("account-a");
  expect(freshSession.isLoginTransitionPending()).toBe(false);
});

test("external session revision cancels login transition", async () => {
  const session = loadSession();

  await session.saveSession(
    createToken("account-a"),
    createUser("account-a"),
    session.getSessionSnapshot()
  );

  const record = JSON.parse(
    localStorage.getItem("vrinloopSession")
  );

  record.revision = "external-revision";

  localStorage.setItem(
    "vrinloopSession",
    JSON.stringify(record)
  );

  expect(session.isLoginTransitionPending()).toBe(false);
  expect(session.getToken()).toBeNull();
});

test("expired token cannot create a login transition", async () => {
  const session = loadSession();

  await expect(
    session.saveSession(
      createToken("account-a", true),
      createUser("account-a"),
      session.getSessionSnapshot()
    )
  ).rejects.toThrow("Invalid session data");

  expect(session.isLoginTransitionPending()).toBe(false);
});

test("token and user identity mismatch is rejected", async () => {
  const session = loadSession();

  await expect(
    session.saveSession(
      createToken("account-a"),
      createUser("account-b"),
      session.getSessionSnapshot()
    )
  ).rejects.toThrow("Invalid session data");
});

test("outdated login snapshot cannot overwrite another session", async () => {
  const session = loadSession();
  const snapshot = session.getSessionSnapshot();

  localStorage.setItem(
    "vrinloopSession",
    JSON.stringify({
      revision: "new-revision",
      session: null,
    })
  );

  await expect(
    session.saveSession(
      createToken("account-a"),
      createUser("account-a"),
      snapshot
    )
  ).rejects.toThrow("Session changed");
});

test("logout clears the active session securely", async () => {
  const session = loadSession();

  await session.saveSession(
    createToken("account-a"),
    createUser("account-a"),
    session.getSessionSnapshot()
  );

  jest.resetModules();

  const freshSession = loadSession();

  expect(await freshSession.clearSession()).toBe(true);
  expect(freshSession.getToken()).toBeNull();
  expect(freshSession.getSessionUser()).toBeNull();
  expect(freshSession.isLoginTransitionPending()).toBe(false);

  const record = JSON.parse(
    localStorage.getItem("vrinloopSession")
  );

  expect(record.session).toBeNull();
});
