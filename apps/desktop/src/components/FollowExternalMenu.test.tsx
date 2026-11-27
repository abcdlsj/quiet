import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FollowExternalMenu } from "./FollowExternalMenu";

afterEach(() => {
  cleanup();
});

describe("FollowExternalMenu", () => {
  it("offers Copy to Inbox and Pin in Inbox when not yet followed", async () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    const onFollow = vi.fn().mockResolvedValue(undefined);
    const onUnfollow = vi.fn().mockResolvedValue(undefined);

    render(
      <FollowExternalMenu
        isFollowed={false}
        onCopyToInbox={onCopy}
        onFollowInPlace={onFollow}
        onUnfollow={onUnfollow}
      />
    );

    const trigger = screen.getByRole("button", { name: "Follow to Inbox" });
    expect(trigger.textContent).toContain("Follow");

    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Follow file to Inbox" })).toBeTruthy();
    expect(screen.getByText("Copy to Inbox")).toBeTruthy();
    expect(screen.getByText("Pin in Inbox (read-only)")).toBeTruthy();

    fireEvent.click(screen.getByText("Pin in Inbox (read-only)"));
    await waitFor(() => expect(onFollow).toHaveBeenCalledTimes(1));
  });

  it("shows Following state with Unfollow and Copy to Inbox options", async () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    const onUnfollow = vi.fn().mockResolvedValue(undefined);

    render(
      <FollowExternalMenu
        isFollowed={true}
        onCopyToInbox={onCopy}
        onFollowInPlace={vi.fn().mockResolvedValue(undefined)}
        onUnfollow={onUnfollow}
      />
    );

    const trigger = screen.getByRole("button", { name: "Following in Inbox" });
    expect(trigger.textContent).toContain("Following");

    fireEvent.click(trigger);
    expect(screen.getByText("Unfollow")).toBeTruthy();
    fireEvent.click(screen.getByText("Copy to Inbox"));
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1));

    fireEvent.click(trigger);
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
});
