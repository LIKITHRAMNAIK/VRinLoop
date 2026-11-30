const MAX_MONEY_RUPEES = 100_000_000_000;
const MAX_MONEY_PAISE = MAX_MONEY_RUPEES * 100;

// ================= PAISE VALIDATION =================

const validatePaise = (amount) => {
  if (
    !Number.isSafeInteger(amount) ||
    Math.abs(amount) > MAX_MONEY_PAISE
  ) {
    throw new Error("Amount exceeds supported monetary limit");
  }

  return amount;
};

// ================= RUPEES TO PAISE =================

const toPaise = (amount, fieldName = "amount") => {
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    throw new Error(`Invalid ${fieldName}`);
  }

  if (amount > MAX_MONEY_RUPEES) {
    throw new Error(`${fieldName} exceeds supported monetary limit`);
  }

  const scaled = amount * 100;
  const paise = Math.round(scaled);

  if (
    !Number.isSafeInteger(paise) ||
    paise / 100 !== amount
  ) {
    throw new Error(`Invalid precision for ${fieldName}`);
  }

  return validatePaise(paise);
};

// ================= PAISE TO RUPEES =================

const fromPaise = (amount) => {
  validatePaise(amount);

  const rupees = amount / 100;

  if (Math.round(rupees * 100) !== amount) {
    throw new Error("Monetary precision loss detected");
  }

  return rupees;
};

// ================= SAFE ADDITION =================

const safeAdd = (a, b) => {
  validatePaise(a);
  validatePaise(b);

  return validatePaise(a + b);
};

// ================= SAFE MULTIPLICATION =================

const safeMultiply = (amount, count) => {
  validatePaise(amount);

  if (
    !Number.isSafeInteger(count) ||
    count < 0
  ) {
    throw new Error("Invalid monetary multiplication");
  }

  const result = amount * count;

  if (
    !Number.isSafeInteger(result) ||
    Math.abs(result) > MAX_MONEY_PAISE
  ) {
    throw new Error("Invalid monetary multiplication");
  }

  return result;
};

module.exports = {
  MAX_MONEY_RUPEES,
  MAX_MONEY_PAISE,
  toPaise,
  fromPaise,
  safeAdd,
  safeMultiply,
};