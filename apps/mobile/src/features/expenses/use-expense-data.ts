import { useCallback, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuth, useSignedInAccount } from "@/features/auth/AuthProvider";
import { useBusinessResource } from "@/features/dashboard/use-business-resource";
import { businessPath, createExpensesApi } from "@/features/expenses/expenses-api";
import { parseCategoryList, parseExpenseList } from "@/features/expenses/parsers";

/** Active business, user, role and a bound expenses API for Section 3 screens. */
export function useExpenseContext() {
  const { activeMembership, authorizedRequest } = useAuth();
  const account = useSignedInAccount();
  const businessId = activeMembership?.businessId ?? null;
  const api = useMemo(
    () => (businessId ? createExpensesApi(authorizedRequest, businessId) : null),
    [authorizedRequest, businessId],
  );
  return {
    businessId,
    role: activeMembership?.role ?? null,
    userId: account?.user.id ?? null,
    api,
  };
}

/** Expense list + categories (for names/icons), with a shared reload. */
export function useExpenseListData() {
  const { businessId } = useExpenseContext();
  const [reloadToken, setReloadToken] = useState(0);
  const expenses = useBusinessResource(
    businessId ? businessPath(businessId, "expenses") : null,
    parseExpenseList,
    reloadToken,
  );
  const categories = useBusinessResource(
    businessId ? businessPath(businessId, "expense-categories") : null,
    parseCategoryList,
    reloadToken,
  );
  const categoryNames = useMemo(() => {
    const map = new Map<string, string>();
    if (categories.state.status === "ready") {
      categories.state.data.forEach((category) => map.set(category.id, category.name));
    }
    return map;
  }, [categories.state]);
  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  return {
    expenses: expenses.state,
    isRefreshing: expenses.isRefreshing,
    categoryNames,
    reload,
  };
}

/**
 * Calls `reload` whenever the screen regains focus (e.g. returning from the
 * create/review flow), but not on the first focus, which already loads.
 */
export function useReloadOnRefocus(reload: () => void) {
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) reload();
      focusedOnce.current = true;
    }, [reload]),
  );
}
