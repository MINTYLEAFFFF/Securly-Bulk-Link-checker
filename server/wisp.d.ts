declare module '@mercuryworkshop/wisp-js/server' {
  import type http from 'node:http';
  import type { Duplex } from 'node:stream';

  export interface WispServerOptions {
    hostname_blacklist: RegExp[] | null;
    hostname_whitelist: RegExp[] | null;
    port_blacklist: Array<number | [number, number]> | null;
    port_whitelist: Array<number | [number, number]> | null;
    allow_direct_ip: boolean;
    allow_private_ips: boolean;
    allow_loopback_ips: boolean;
    stream_limit_per_host: number;
    stream_limit_total: number;
    allow_udp_streams: boolean;
    allow_tcp_streams: boolean;
    dns_ttl: number;
    dns_cache_size: number;
    dns_method: string;
    dns_servers: string[] | null;
    dns_result_order: string;
    parse_real_ip: boolean;
    parse_real_ip_from: string[];
    send_buffer_size: number;
    wisp_version: number;
    wisp_motd: string | null;
  }

  export const server: {
    options: WispServerOptions;
    routeRequest: (
      request: http.IncomingMessage,
      socket: Duplex,
      head: Buffer,
      conn_options?: Record<string, unknown>,
    ) => void;
    parse_real_ip: (
      headers: http.IncomingHttpHeaders,
      client_ip: string | undefined,
    ) => string | undefined;
  };
}
