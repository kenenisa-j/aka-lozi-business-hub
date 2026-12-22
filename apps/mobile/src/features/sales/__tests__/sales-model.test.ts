import {
  isSalesOperator,
  isValidPriceInput,
  parseOperatorInvites,
  parseSalesOperators,
  parseSellableProducts,
  productTitle,
} from "@/features/sales/model";

describe("sales operator role", () => {
  it("recognises only the sales operator", () => {
    expect(isSalesOperator("sales_operator")).toBe(true);
    for (const role of ["partner", "manager", "accountant", "staff", null, undefined] as const) {
      expect(isSalesOperator(role)).toBe(false);
    }
  });
});

describe("products", () => {
  it("reads products with their current price and skips broken rows", () => {
    const products = parseSellableProducts({
      products: [
        { id: "1", inventoryItemId: "i1", name: "Peanut butter", sizeLabel: "250g", unitLabel: "jar", isActive: true, price: "150.00", currency: "ETB" },
        { id: "2", name: "Peanut butter", sizeLabel: "1kg", isActive: false, price: null },
        { nope: true },
      ],
    });
    expect(products.map((p) => productTitle(p))).toEqual(["Peanut butter 250g", "Peanut butter 1kg"]);
    expect(products[0]?.price).toBe("150.00");
    expect(products[1]?.isActive).toBe(false);
    expect(products[1]?.price).toBeNull();
  });

  it("rejects an unexpected response", () => {
    expect(() => parseSellableProducts({})).toThrow();
    expect(() => parseSellableProducts(null)).toThrow();
  });

  it("accepts plain ETB prices only", () => {
    for (const ok of ["150", "99.5", "0.01", " 20 "]) expect(isValidPriceInput(ok)).toBe(true);
    for (const bad of ["0", "0.00", "-5", "abc", "1.234", "", "1,000"]) expect(isValidPriceInput(bad)).toBe(false);
  });
});

describe("team", () => {
  it("reads invitations and ignores unknown statuses", () => {
    const invites = parseOperatorInvites({
      invites: [
        { id: "a", label: "Stall", codeHint: "H9K", status: "active", expiresAt: "2026-12-26T00:00:00Z" },
        { id: "b", status: "weird", expiresAt: "2026-12-26T00:00:00Z" },
      ],
    });
    expect(invites).toHaveLength(1);
    expect(invites[0]?.status).toBe("active");
  });

  it("reads operators", () => {
    const operators = parseSalesOperators({
      operators: [{ userId: "u1", fullName: "Selam", status: "active" }, { userId: "u2", status: "suspended" }],
    });
    expect(operators.map((o) => [o.fullName, o.status])).toEqual([
      ["Selam", "active"],
      ["Sales operator", "suspended"],
    ]);
  });
});
