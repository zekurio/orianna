import { type GuildChannel, type GuildMember, OverwriteType, PermissionFlags } from "@fluxerjs/core";
import { Effect, Layer } from "effect";
import { UserError } from "../commands/command.ts";
import { Fluxer, request } from "../fluxer.ts";
import { CurrentGuild } from "../guild.ts";
import { Settings } from "../settings/settings.ts";
import { GuildAccess, MemberPermissions, ruleSets } from "./rules.ts";

/** Looks members up in the guild. Rules are read on every check, so changed ones apply at once. */
export const FluxerGuildAccess = Layer.effect(
  GuildAccess,
  Effect.gen(function* () {
    const { client } = yield* Fluxer;
    const { id: guildId } = yield* CurrentGuild;
    const settings = yield* Settings;
    const guild = request("fetching the guild", () => client.guilds.resolve(guildId));

    const permissionsOf = Effect.fn("GuildAccess.permissionsOf")(function* (userId: string) {
      const g = yield* guild;
      if (g.ownerId === userId) return new MemberPermissions("owner", []);

      const member = yield* request("fetching a member", () => g.members.fetch(userId)).pipe(
        Effect.catchIf(
          (err) => err.notFound,
          () => Effect.fail(new UserError({ message: `<@${userId}> isn't a member of this server.` })),
        ),
      );
      if (member.permissions.has("Administrator")) return new MemberPermissions("administrator", []);

      const position = (id: string) => g.roles.get(id)?.position ?? 0;
      const roleIds = member.roles.roleIds
        .filter((id) => id !== g.id)
        .sort((a, b) => position(a) - position(b));
      const { permissions } = yield* settings.get;
      return new MemberPermissions(
        null,
        ruleSets(permissions, {
          roleIds,
          manageExpressions: member.permissions.has("ManageExpressions"),
        }),
      );
    });

    return {
      permissionsOf,
      can: (userId, permission) =>
        permissionsOf(userId).pipe(Effect.map((permissions) => permissions.has(permission))),
      unknownRoles: Effect.gen(function* () {
        const g = yield* guild;
        const roles = new Set((yield* request("fetching roles", () => g.fetchRoles())).map((r) => r.id));
        const { permissions } = yield* settings.get;
        return Object.keys(permissions.roles).filter((id) => !roles.has(id));
      }),
    };
  }),
);

interface OverwriteMask {
  readonly allow: bigint;
  readonly deny: bigint;
}

/**
 * Returns a predicate checking whether a member can see `channel`, precomputing
 * overwrite bitmasks once instead of parsing them for every member.
 *
 * `member.permissionsIn` from fluxer.js skips the @everyone overwrite (it only
 * applies overwrites for roles the member holds, and @everyone is never in that
 * list), so a channel hidden from @everyone looks visible to members without
 * roles. This applies overwrites in the usual order: @everyone, then the
 * member's roles combined, then the member.
 */
export function channelViewer(channel: GuildChannel): (member: GuildMember) => boolean {
  const roleOverwrites = new Map<string, OverwriteMask>();
  const memberOverwrites = new Map<string, OverwriteMask>();
  for (const o of channel.permissionOverwrites.toJSON()) {
    const mask: OverwriteMask = {
      allow: BigInt(o.allow || "0"),
      deny: BigInt(o.deny || "0"),
    };
    if (o.type === OverwriteType.Role) {
      const prev = roleOverwrites.get(o.id);
      if (prev) {
        roleOverwrites.set(o.id, { allow: prev.allow | mask.allow, deny: prev.deny | mask.deny });
      } else {
        roleOverwrites.set(o.id, mask);
      }
    } else if (o.type === OverwriteType.Member) {
      if (!memberOverwrites.has(o.id)) memberOverwrites.set(o.id, mask);
    }
  }

  return (member) => {
    const guild = member.guild;
    if (guild.ownerId === member.id) return true;

    let perms = guild.roles.get(guild.id)?.permissions.bitfield ?? 0n;
    const roleIds = member.roles.roleIds;
    for (const id of roleIds) {
      if (id === guild.id) continue;
      perms |= guild.roles.get(id)?.permissions.bitfield ?? 0n;
    }
    if (perms & PermissionFlags.Administrator) return true;

    const everyone = roleOverwrites.get(guild.id);
    if (everyone) perms = (perms & ~everyone.deny) | everyone.allow;

    if (roleOverwrites.size > 0) {
      let allow = 0n;
      let deny = 0n;
      for (const id of roleIds) {
        if (id === guild.id) continue;
        const o = roleOverwrites.get(id);
        if (!o) continue;
        allow |= o.allow;
        deny |= o.deny;
      }
      perms = (perms & ~deny) | allow;
    }

    const own = memberOverwrites.get(member.id);
    if (own) perms = (perms & ~own.deny) | own.allow;

    return (perms & PermissionFlags.ViewChannel) !== 0n;
  };
}

/** Whether a member can see a channel. */
export function canView(member: GuildMember, channel: GuildChannel): boolean {
  return channelViewer(channel)(member);
}
