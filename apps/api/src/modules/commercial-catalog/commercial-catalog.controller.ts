import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  GoneException,
  Get,
  Header,
  Injectable,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Public } from "../../common/decorators/public.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { CommercialCatalogService } from "./commercial-catalog.service";
import {
  CommercialListQueryDto,
  SaveCommercialProductDto,
} from "./dto/save-commercial-product.dto";

@Injectable()
export class CommercialCatalogAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const user = context.switchToHttp().getRequest().user;
    if (
      !user?.id ||
      !Array.isArray(user.roles) ||
      user.roles.some((r: string) =>
        ["nurse", "treatment_staff"].includes(r),
      ) ||
      !user.roles.some((r: string) =>
        ["admin", "inventory_manager"].includes(r),
      )
    )
      throw new ForbiddenException();
    return true;
  }
}

@Controller("commercial-catalog")
@Roles("admin", "inventory_manager")
@UseGuards(CommercialCatalogAdminGuard)
export class CommercialCatalogController {
  constructor(private readonly catalog: CommercialCatalogService) {}
  @Get() list(@Query() query: CommercialListQueryDto) {
    return this.catalog.list(query.page, query.pageSize);
  }
  @Get("components/options") options() {
    return this.catalog.options();
  }
  @Get(":publicId") detail(@Param("publicId") publicId: string) {
    return this.catalog.detail(publicId);
  }
  @Post() create(
    @Body() _dto: SaveCommercialProductDto,
    @CurrentUser("id") _userId: string,
  ) {
    throw new GoneException(
      "Crea y edita el producto desde Productos y su sección Tienda",
    );
  }
  @Put(":publicId") update(
    @Param("publicId") _publicId: string,
    @Body() _dto: SaveCommercialProductDto,
    @CurrentUser("id") _userId: string,
  ) {
    throw new GoneException(
      "Edita el producto desde Productos y su sección Tienda",
    );
  }
}

/** Only this read route opts out of JWT. No public write route exists. */
@Controller("storefront")
export class StorefrontCatalogController {
  constructor(private readonly catalog: CommercialCatalogService) {}
  @Public()
  @Get("catalog")
  @Header("Cache-Control", "no-store")
  catalogRead() {
    return this.catalog.storefront();
  }
}
