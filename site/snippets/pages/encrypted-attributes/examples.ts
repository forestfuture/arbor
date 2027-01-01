import { User } from "./src/models/user";

export async function encrypting() {
  // #region encrypt
  const user = await User.create({ name: "Jane", email: "jane@example.com", ssn: "123-45-6789" });
  console.log(user.ssn); // "123-45-6789", while its column holds "arbor1r.AAECAwQF…"

  await user.update({ ssn: "987-65-4321" }); // encrypted again
  // #endregion encrypt
  return user;
}

export async function querying() {
  // #region query
  const jane = await User.findBy({ email: "Jane@example.com" }); // normalized, then encrypted
  const both = await User.where({ email: ["jane@example.com", "sam@example.com"] }).toArray();
  const withoutSsn = await User.where({ ssn: null }).count();
  // #endregion query
  return { jane, both, withoutSsn };
}

export function refused() {
  // #region refused
  // @ts-expect-error -- ssn isn't deterministic, so only null can match it
  const bySsn = User.where({ ssn: "123-45-6789" }); // throws TypeError
  // #endregion refused
  return bySsn;
}

// #region encrypt-rows
/** Encrypts every user again under the newest key, and resolves to how many needed it. */
export async function encryptUsers(): Promise<number> {
  let encrypted = 0;
  for await (const user of User.unscoped().findEach()) {
    if (await user.encrypt()) encrypted += 1;
  }
  return encrypted;
}
// #endregion encrypt-rows
