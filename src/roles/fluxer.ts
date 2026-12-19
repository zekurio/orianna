import { Events, PermissionFlags, Routes } from "@fluxerjs/core";
import { Effect, Layer } from "effect";
import type { ReactionEmoji } from "../emoji.ts";
import {
  clearMessageReaction,
  editMessage,
  Fluxer,
  listen,
  orNotFound,
  reactionUsers,
  reactToMessage,
  removeMessageReaction,
  request,
} from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { NO_MENTIONS, sendOptions } from "../messages/fluxer.ts";
import { attachReactions } from "../reactions.ts";
import { type MenuReaction, RoleGuild, type RoleMenus } from "./menus.ts";

/**
 * A role with any of these isn't handed out by reaction, so a mistyped role ID
 * can't make someone a moderator.
 */
const ELEVATED =
  PermissionFlags.Administrator |
  PermissionFlags.ManageGuild |
  PermissionFlags.ManageRoles |
  PermissionFlags.ManageChannels |
  PermissionFlags.ManageMessages |
  PermissionFlags.ManageWebhooks |
  PermissionFlags.ManageExpressions |
  PermissionFlags.ManageNicknames |
  PermissionFlags.KickMembers |
  PermissionFlags.BanMembers |
  PermissionFlags.ModerateMembers |
  PermissionFlags.MuteMembers |
  PermissionFlags.DeafenMembers |
  PermissionFlags.MoveMembers |
  PermissionFlags.MentionEveryone |
  PermissionFlags.ViewAuditLog;

/** Role menus through fluxer.js. */
export const FluxerRoleGuild = Layer.effect(
  RoleGuild,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const { id: guildId } = yield* CurrentGuild;
    const guild = request("fetching the guild", () => client.guilds.resolve(guildId));
    const auditLog = (reason: string) => ({ headers: { "X-Audit-Log-Reason": reason } });

    return {
      vetRoles: (roleIds) =>
        Effect.gen(function* () {
          const g = yield* guild;
          const [roleList, me] = yield* Effect.all(
            [
              request("fetching roles", () => g.fetchRoles()),
              request("fetching the bot member", () => g.members.fetchMe()),
            ],
            { concurrency: "unbounded" },
          );
          const roles = new Map(roleList.map((r) => [r.id, r]));
          const owner = g.ownerId === me.id;
          const top = Math.max(0, ...me.roles.roleIds.map((id) => roles.get(id)?.position ?? 0));

          const problems = new Map<string, string>();
          for (const id of roleIds) {
            const role = roles.get(id);
            const problem = !role
              ? "there is no such role"
              : id === g.id
                ? "that's the @everyone role"
                : !owner && !me.permissions.has("ManageRoles")
                  ? "the bot doesn't have Manage Roles"
                  : !owner && role.position >= top
                    ? "the bot's highest role isn't above it"
                    : (role.permissions.bitfield & ELEVATED) !== 0n
                      ? "it has moderator permissions"
                      : undefined;
            if (problem) problems.set(id, problem);
          }
          return problems;
        }),

      memberRoles: (userId) =>
        guild.pipe(
          Effect.flatMap((g) => request("fetching a member", () => g.members.fetch(userId))),
          Effect.map((member): readonly string[] | null => member.roles.roleIds),
          orNotFound(() => null),
        ),

      addRole: (userId, roleId, reason) =>
        request("giving a role", () =>
          client.rest.put(Routes.guildMemberRole(guildId, userId, roleId), auditLog(reason)),
        ).pipe(Effect.asVoid),

      removeRole: (userId, roleId, reason) =>
        request("taking a role", () =>
          client.rest.delete(Routes.guildMemberRole(guildId, userId, roleId), auditLog(reason)),
        ).pipe(Effect.asVoid),

      post: (channelId, body) =>
        request("posting a menu", () => client.channels.send(channelId, sendOptions(body, NO_MENTIONS))).pipe(
          Effect.map((message) => message.id),
        ),

      edit: (channelId, messageId, body) => editMessage(client, channelId, messageId, body, "editing a menu"),

      delete: (channelId, messageId) =>
        request("deleting a menu", () => client.rest.delete(Routes.channelMessage(channelId, messageId))).pipe(
          Effect.asVoid,
          orNotFound(() => undefined),
        ),

      reactions: (channelId, messageId) =>
        request("fetching a menu message", () =>
          client.rest.get<{ reactions?: readonly { emoji: ReactionEmoji; me?: boolean }[] }>(
            Routes.channelMessage(channelId, messageId),
          ),
        ).pipe(
          Effect.map((m): MenuReaction[] | null =>
            (m.reactions ?? []).map((r) => ({ emoji: r.emoji, me: Boolean(r.me) })),
          ),
          orNotFound(() => null),
        ),

      react: (channelId, messageId, emoji) => reactToMessage(client, channelId, messageId, emoji),

      removeReaction: (channelId, messageId, emoji, userId) =>
        removeMessageReaction(client, channelId, messageId, emoji, userId),

      clearReaction: (channelId, messageId, emoji) =>
        clearMessageReaction(client, channelId, messageId, emoji),

      reactionUsers: (channelId, messageId, emoji) => reactionUsers(client, channelId, messageId, emoji),
    };
  }),
);

/** Feeds reactions, deleted messages and departing members into the role menus, until the scope closes. */
export const attachRoleMenuEvents = Effect.fnUntraced(function* (menus: RoleMenus) {
  const { id: guildId } = yield* CurrentGuild;
  yield* attachReactions(menus, "role menu", guildId);
  yield* listen(
    Events.MessageDelete,
    "role menu message delete",
    (message) => menus.messageDeleted(message.id),
    (message) => message.guildId === guildId,
  );
  yield* listen(
    Events.MessageDeleteBulk,
    "role menu message delete",
    (p) => Effect.forEach(p.ids, (id) => menus.messageDeleted(id), { discard: true }),
    (p) => p.guildId === guildId,
  );
  yield* listen(
    Events.GuildMemberRemove,
    "role menu member leave",
    (member) => menus.memberLeft(member.id),
    (member) => member.guild.id === guildId,
  );
});
